import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Layer, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Connection, Signer, Wallets } from "../../src/index.ts";
import { alice, asked, bob, gives, wallet as scripted, wire } from "../signer/wallet/scripted.ts";
import { announcing, app, listed, turn, until } from "./app.ts";

/**
 * `document`, as far as a cookie goes: a jar, and every text it was given. A partitioned cookie is
 * another one than the usual cookie of the same name, and the older of the two is read first.
 */
const browser = (held: Record<string, string> = {}) => {
  const jar = new Map(Object.entries(held));
  const written: Array<string> = [];
  const document = {
    get cookie() {
      return [...jar].map(([name, value]) => `${name.replace("|", "")}=${value}`).join("; ");
    },
    set cookie(text: string) {
      written.push(text);
      const [, name, value] = /^([^=]*)=([^;]*)/.exec(text)!;
      const key = text.includes("; Partitioned") ? `${name}|` : name!;
      if (text.includes("; Max-Age=0;")) jar.delete(key);
      else jar.set(key, value!);
    },
  };
  return { document, written };
};

/** Puts a `document` on `globalThis` for as long as the scope. */
const page = (document: object) =>
  Effect.acquireRelease(
    Effect.sync(() => Object.assign(globalThis, { document })),
    () => Effect.sync(() => void Reflect.deleteProperty(globalThis, "document")),
  );

const connected = { _tag: "Connected", wallet: "one", accounts: [alice], chainId: 1 } as const;

/** A wallet that gives alice without a prompt, and one prompt away. */
const willing = (accounts: ReadonlyArray<string> = [wire.alice]) =>
  scripted({
    eth_accounts: gives(accounts),
    eth_requestAccounts: gives(accounts),
    eth_chainId: gives("0x1"),
  });

/** A visit: what runs in it has the layer over these wallets, and the page closes when it ends. */
const visit = (
  wallets: Layer.Layer<Wallets.Wallets>,
  options?: Parameters<typeof Connection.remembered>[0],
) => Effect.provide(Connection.remembered(options).pipe(Layer.provideMerge(wallets)));

/** The cookie of a visit that left alice connected to the wallet "one". */
const cookieOf = (state: Connection.State) =>
  Connection.toCookie(state).split(";")[0]!.slice("connection=".length);

/** A page in a frame, whose browser keeps the cookies that `keeps` lets through. */
const framed = Effect.fnUntraced(function* (keeps: (cookie: string) => boolean) {
  const { document, written } = browser();
  const refusing = Object.defineProperty({}, "cookie", {
    get: () => document.cookie,
    set: (text: string) => {
      if (keeps(text)) document.cookie = text;
      else written.push(`refused ${text}`);
    },
  });
  yield* page(refusing);
  yield* Effect.acquireRelease(
    Effect.sync(() => Object.assign(globalThis, { window: { parent: {} } })),
    () => Effect.sync(() => void Reflect.deleteProperty(globalThis, "window")),
  );
  return written;
});

describe("Connection.remembered, in a frame", () => {
  const partitioned = { partitioned: true };
  const connecting = { _tag: "Connecting", wallet: "one" } as const;
  const visits = (options?: Parameters<typeof Connection.remembered>[0]) =>
    Effect.gen(function* () {
      yield* turn;
      yield* Connection.connect(listed("one", willing()));
      yield* turn;
    }).pipe(visit(Wallets.of([]), options));

  it.effect("of another site, writes the cookie its browser keeps", () =>
    Effect.gen(function* () {
      const written = yield* framed((cookie) => cookie.includes("Partitioned"));
      yield* visits();
      assert.deepStrictEqual(written, [
        `refused ${Connection.toCookie(connecting)}`,
        Connection.toCookie(connecting, partitioned),
        Connection.toCookie(connected, partitioned),
      ]);
      // and finds it again
      const again = willing();
      yield* until("Connected").pipe(visit(Wallets.of([listed("one", again)])));
      assert.deepStrictEqual(asked(again), ["eth_accounts", "eth_chainId"]);
    }),
  );

  it.effect('of another site, does so for `sameSite: "none"` too', () =>
    Effect.gen(function* () {
      const written = yield* framed((cookie) => cookie.includes("Partitioned"));
      yield* visits({ sameSite: "none" });
      assert.deepStrictEqual(written, [
        `refused ${Connection.toCookie(connecting, { sameSite: "none" })}`,
        Connection.toCookie(connecting, partitioned),
        Connection.toCookie(connected, partitioned),
      ]);
    }),
  );

  it.effect("of its own site, writes the usual one", () =>
    Effect.gen(function* () {
      const written = yield* framed(() => true);
      yield* visits();
      assert.deepStrictEqual(written, [
        Connection.toCookie(connecting),
        Connection.toCookie(connected),
      ]);
    }),
  );

  it.effect("writes the one that is read, when its browser has both", () =>
    Effect.gen(function* () {
      let keeps = "Partitioned";
      yield* framed((cookie) => cookie.includes(keeps));
      yield* visits();
      // from now on, it keeps the usual one too
      keeps = "";
      const wallets = Wallets.of([listed("one", willing())]);
      yield* Effect.gen(function* () {
        yield* until("Connected");
        yield* Connection.disconnect;
        yield* turn;
      }).pipe(visit(wallets));
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Connection.get, { _tag: "Disconnected", left: "one" });
      }).pipe(visit(wallets));
    }),
  );

  it.effect("ends the usual cookie once its options ask for the other", () =>
    Effect.gen(function* () {
      const written = yield* framed(() => true);
      yield* visits();
      written.length = 0;
      const wallets = Wallets.of([listed("one", willing())]);
      // the connection is not lost on the way
      yield* Effect.gen(function* () {
        yield* until("Connected");
        yield* turn;
        assert.include(written[0], "Max-Age=0; SameSite=None; Secure");
        assert.isTrue(written.slice(1).every((cookie) => cookie.includes("; Partitioned")));
        yield* Connection.disconnect;
        yield* turn;
      }).pipe(visit(wallets, partitioned));
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Connection.get, { _tag: "Disconnected", left: "one" });
      }).pipe(visit(wallets, partitioned));
    }),
  );

  it.effect("with both, starts from the one its options ask for", () =>
    Effect.gen(function* () {
      yield* framed(() => true);
      const { document } = globalThis as unknown as { document: { cookie: string } };
      document.cookie = Connection.toCookie(connected);
      document.cookie = Connection.toCookie({ _tag: "Disconnected", left: "one" }, partitioned);
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Connection.get, { _tag: "Disconnected", left: "one" });
      }).pipe(visit(Wallets.of([]), partitioned));
    }),
  );

  it.effect("writes the cookie its options name, and no other", () =>
    Effect.gen(function* () {
      const written = yield* framed(() => false);
      for (const options of [{ sameSite: "lax" }, { partitioned: false }, partitioned] as const) {
        written.length = 0;
        yield* visits(options);
        assert.deepStrictEqual(
          written,
          [connecting, connected].map((state) => `refused ${Connection.toCookie(state, options)}`),
        );
      }
    }),
  );
});

describe("Connection.remembered, as the page opens", () => {
  const signing = () =>
    scripted({ eth_accounts: gives([wire.alice]), eth_chainId: gives("0x1"), personal_sign });
  const personal_sign = gives(`0x${"11".repeat(65)}`);
  /** What an app does first, in a visit that finds the wallet "one" again. */
  const opening = (provider = signing()) =>
    Effect.fnUntraced(function* <A, E>(
      first: Effect.Effect<A, E, Connection.Connection | Signer.Signer>,
    ) {
      yield* page(browser({ connection: cookieOf(connected) }).document);
      return yield* Effect.provide(first, Signer.connected()).pipe(
        visit(Wallets.of([listed("one", provider)])),
      );
    }, Effect.scoped);

  it.effect("signs at once, with the wallet of the last visit", () =>
    Effect.gen(function* () {
      const message = Signer.signMessage("hello");
      assert.strictEqual(yield* opening()(message), `0x${"11".repeat(65)}`);
      const provider = signing();
      const { session } = Connection;
      assert.strictEqual((yield* opening(provider)(session)).provider, provider);
      // with a page that watches the state already
      const watching = Effect.forkChild(Stream.runDrain(Connection.changes));
      const watched = yield* opening(provider)(Effect.andThen(watching, session));
      assert.strictEqual(watched.provider, provider);
    }),
  );

  it.effect("signs with the wallet that was asked, once its approval is there", () =>
    Effect.gen(function* () {
      const asking = { _tag: "Connecting", wallet: "one" } as const;
      for (const state of [asking, { ...asking, replaces: { ...connected, wallet: "before" } }]) {
        yield* page(browser({ connection: cookieOf(state) }).document);
        let accounts: ReadonlyArray<string> = [];
        const provider = scripted({
          eth_accounts: () => Effect.sync(() => accounts),
          eth_chainId: gives("0x1"),
          personal_sign,
        });
        const late = yield* announcing;
        yield* Effect.gen(function* () {
          const signed = yield* Effect.forkChild(Signer.signMessage("hello"));
          // it is waited for, then asked
          yield* TestClock.adjust("300 millis");
          yield* late.announce(listed("one", provider));
          yield* TestClock.adjust("300 millis");
          assert.strictEqual((yield* Connection.get)._tag, "Connecting");
          assert.isUndefined(signed.pollUnsafe());
          accounts = [wire.alice];
          yield* TestClock.adjust("200 millis");
          assert.strictEqual(yield* Fiber.join(signed), `0x${"11".repeat(65)}`);
        }).pipe(Effect.provide(Signer.connected()), visit(late.layer));
      }
    }),
  );

  it.effect("signs once the wallet around the page has asked its user", () =>
    Effect.gen(function* () {
      yield* page(browser().document);
      const answer = yield* Deferred.make<unknown>();
      const provider = scripted({
        eth_accounts: gives([]),
        eth_requestAccounts: () => Deferred.await(answer),
        eth_chainId: gives("0x1"),
        personal_sign,
      });
      yield* Effect.gen(function* () {
        const signed = yield* Effect.forkChild(Signer.signMessage("hello"));
        yield* TestClock.adjust("1 minute");
        assert.isUndefined(signed.pollUnsafe());
        yield* Deferred.succeed(answer, [wire.alice]);
        assert.strictEqual(yield* Fiber.join(signed), `0x${"11".repeat(65)}`);
      }).pipe(
        Effect.provide(Signer.connected()),
        visit(Wallets.of([{ ...listed("one", provider), host: true }])),
      );
    }),
  );

  it.effect("signs with no wallet that the user is asked to connect", () =>
    Effect.gen(function* () {
      const asking = { _tag: "Connecting", wallet: "one" } as const;
      yield* page(browser({ connection: cookieOf(asking) }).document);
      const late = yield* announcing;
      yield* Effect.gen(function* () {
        const never = scripted({ eth_requestAccounts: () => Effect.never });
        yield* Effect.forkChild(Connection.connect(listed("two", never)));
        yield* turn;
        // said at once: the wallet of the last visit is still waited for
        const error = yield* Effect.flip(Signer.signMessage("hello"));
        assert.strictEqual(error.message, "A wallet is being asked to connect");
      }).pipe(Effect.provide(Signer.connected()), visit(late.layer));
    }),
  );

  it.effect("finds it again when another wallet is asked at once, and refused", () =>
    Effect.gen(function* () {
      const two = scripted({
        eth_requestAccounts: () =>
          Effect.andThen(Effect.sleep("100 millis"), Effect.fail({ code: 4001, message: "No" })),
      });
      const provider = signing();
      const state = yield* opening(provider)(
        Effect.gen(function* () {
          const connecting = yield* Effect.forkChild(
            Effect.flip(Connection.connect(listed("two", two))),
            { startImmediately: true },
          );
          yield* turn;
          yield* TestClock.adjust("100 millis");
          assert.strictEqual((yield* Fiber.join(connecting))._tag, "SignerRejected");
          return yield* Connection.get;
        }),
      );
      assert.deepStrictEqual(state, connected);
      assert.deepStrictEqual(asked(provider), ["eth_accounts", "eth_chainId"]);
    }),
  );
});

describe("Connection.remembered: what the cookie has", () => {
  const stored = { ...connected, _tag: "Reconnecting" } as const;
  const none = { _tag: "Disconnected" } as const;
  /** A page whose browser holds this connection, and what it holds now. */
  const holding = Effect.fnUntraced(function* (state: Connection.State = connected) {
    const { document, written } = browser({ connection: cookieOf(state) });
    yield* page(document);
    return { written, held: () => Connection.fromCookie(document.cookie) };
  });
  const locked = () => willing([]);

  it.effect("the wallet that is asked, beside the one that is connected", () =>
    Effect.gen(function* () {
      const { held } = yield* holding();
      const answer = yield* Deferred.make<never, unknown>();
      const two = scripted({ eth_requestAccounts: () => Deferred.await(answer) });
      const picks = Effect.gen(function* () {
        yield* until("Connected");
        const connecting = yield* Effect.forkChild(
          Effect.exit(Connection.connect(listed("two", two))),
        );
        yield* turn;
        assert.deepStrictEqual<unknown>(held(), { ...stored, asked: "two" });
        return connecting;
      });
      const wallets = Wallets.of([listed("one", willing())]);

      // the page closes on it: it stays
      yield* picks.pipe(visit(wallets));
      assert.deepStrictEqual<unknown>(held(), { ...stored, asked: "two" });

      // given up, or refused
      for (const ends of [
        Connection.cancel,
        Deferred.fail(answer, { code: 4001, message: "No" }),
      ]) {
        yield* Effect.gen(function* () {
          const connecting = yield* picks;
          yield* ends;
          yield* Fiber.join(connecting);
          yield* turn;
          assert.deepStrictEqual<unknown>(held(), stored);
        }).pipe(visit(wallets));
      }
    }),
  );

  it.effect("nothing new, as long as the user connected nothing here", () =>
    Effect.gen(function* () {
      // no cookie, or one of the next release, which this one cannot read
      for (const held of [{}, { connection: encodeURIComponent('{"v":2,"wallet":"one"}') }]) {
        const { document, written } = browser(held);
        yield* page(document);
        const before = document.cookie;
        yield* turn.pipe(visit(Wallets.of([listed("one", willing())])));
        assert.deepStrictEqual(written, []);
        assert.strictEqual(document.cookie, before);
        yield* Effect.gen(function* () {
          yield* Connection.connect(listed("one", willing()));
          yield* turn;
        }).pipe(visit(Wallets.of([listed("one", willing())])));
        assert.deepStrictEqual<unknown>(Connection.fromCookie(document.cookie), stored);
      }
    }),
  );

  it.effect("the wallet that did not answer at this visit: it is asked at the next one", () =>
    Effect.gen(function* () {
      const { held, written } = yield* holding();
      const silent = scripted({ eth_accounts: () => Effect.never });
      const visits = [
        // not there, or not at once
        [Wallets.of([]), "2 seconds"],
        [Wallets.of([]), 0],
        // locked
        [Wallets.of([listed("one", locked())]), "2 seconds"],
        // there, with no answer
        [Wallets.of([listed("one", silent)]), "2 seconds"],
      ] as const;
      for (const [wallets, reconnectTimeout] of visits) {
        written.length = 0;
        yield* Effect.gen(function* () {
          yield* turn;
          yield* TestClock.adjust("4 seconds");
          yield* until("Disconnected");
          yield* turn;
        }).pipe(visit(wallets, { reconnectTimeout }));
        assert.deepStrictEqual<unknown>(held(), stored);
        // Written as the page opens, and not again: another tab may have changed it by then.
        assert.strictEqual(written.length, 1);
      }
      yield* until("Connected").pipe(visit(Wallets.of([listed("one", willing())])));

      // The user picks another one, and says no: the first is still to be asked.
      yield* Effect.gen(function* () {
        yield* until("Disconnected");
        const no = scripted({
          eth_requestAccounts: () => Effect.fail({ code: 4001, message: "No" }),
        });
        yield* Effect.exit(Connection.connect(listed("two", no)));
        yield* turn;
      }).pipe(visit(Wallets.of([listed("one", locked())])));
      assert.deepStrictEqual<unknown>(held(), stored);
    }),
  );

  it.effect("the wallet the user left: a disconnect after it keeps it", () =>
    Effect.gen(function* () {
      const { held } = yield* holding({ _tag: "Disconnected", left: "one" });
      const provider = willing();
      const wallets = Wallets.of([{ ...listed("one", provider), host: true }]);
      yield* Effect.andThen(Connection.disconnect, turn).pipe(visit(wallets));
      assert.deepStrictEqual<unknown>(held(), { ...none, left: "one" });
      yield* turn.pipe(visit(wallets));
      assert.deepStrictEqual(asked(provider), []);
    }),
  );

  it.effect("nothing, once the user disconnected, and the wallet that took its accounts back", () =>
    Effect.gen(function* () {
      const provider = willing();
      const ways = [
        [Connection.disconnect, { ...none, left: "one" }],
        [Effect.sync(() => provider.emit("accountsChanged", [])), stored],
      ] as const;
      for (const [disconnects, left] of ways) {
        yield* Effect.gen(function* () {
          const { held } = yield* holding();
          yield* Effect.gen(function* () {
            yield* until("Connected");
            yield* disconnects;
            yield* turn;
          }).pipe(visit(Wallets.of([listed("one", provider)])));
          assert.deepStrictEqual<unknown>(held(), left);
        }).pipe(Effect.scoped);
      }
      // before the wallet answered
      const { held } = yield* holding();
      const { layer } = yield* announcing;
      yield* Effect.andThen(Connection.disconnect, turn).pipe(visit(layer));
      assert.deepStrictEqual<unknown>(held(), { ...none, left: "one" });
    }),
  );

  it.effect("nothing, once the user left the wallet that did not answer", () =>
    Effect.gen(function* () {
      const no = scripted({
        eth_requestAccounts: () => Effect.fail({ code: 4001, message: "No" }),
      });
      const broken = scripted({
        eth_accounts: gives([]),
        eth_requestAccounts: () => Effect.fail({ code: -32603, message: "Broken" }),
      });
      const refused = Effect.exit(Connection.connect(listed("two", no)));
      const ways = [
        [listed("one", locked()), Effect.void],
        [listed("one", locked()), refused],
        // around the page, it was asked with a prompt
        [{ ...listed("one", broken), host: true }, Effect.void],
      ] as const;
      for (const [wallet, first] of ways) {
        const { held } = yield* holding();
        let ended = 0;
        const one = { ...wallet, disconnect: Effect.sync(() => void ended++) };
        yield* Effect.gen(function* () {
          yield* until("Disconnected");
          yield* turn;
          yield* first;
          yield* Connection.disconnect;
          assert.deepStrictEqual(yield* Connection.get, { ...none, left: "one" });
          yield* turn;
        }).pipe(visit(Wallets.of([one])));
        assert.strictEqual(ended, 1);
        assert.deepStrictEqual<unknown>(held(), { ...none, left: "one" });

        // the next visit asks nobody
        const again = willing();
        yield* Effect.andThen(turn, TestClock.adjust("4 seconds")).pipe(
          visit(Wallets.of([listed("one", again)])),
        );
        assert.deepStrictEqual(asked(again), []);
      }
    }),
  );

  it.effect("the wallet that took the place of the one that did not answer, which is ended", () =>
    Effect.gen(function* () {
      const { held } = yield* holding();
      let ended = 0;
      const one = { ...listed("one", locked()), disconnect: Effect.sync(() => void ended++) };
      yield* Effect.gen(function* () {
        yield* until("Disconnected");
        yield* Connection.connect(listed("two", willing()));
        yield* turn;
        assert.strictEqual(ended, 1);
        assert.deepStrictEqual<unknown>(held(), { ...stored, wallet: "two" });
        // It is no longer the one to leave.
        yield* Connection.disconnect;
        assert.strictEqual(ended, 1);
        assert.deepStrictEqual(yield* Connection.get, { ...none, left: "two" });
      }).pipe(visit(Wallets.of([one])));
    }),
  );
});

describe("Connection.remembered", () => {
  it.effect("finds the connection of the last visit again, with no prompt", () =>
    Effect.gen(function* () {
      const { document } = browser({ theme: "dark" });
      yield* page(document);
      const provider = willing();
      const wallet = listed("one", provider);

      // A first visit: nothing is remembered, and no wallet is asked.
      yield* Effect.gen(function* () {
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, { _tag: "Disconnected" });
        assert.deepStrictEqual(asked(provider), []);
        yield* Connection.connect(wallet);
        yield* turn;
      }).pipe(visit(Wallets.of([wallet])));
      const stored = { ...connected, _tag: "Reconnecting" };
      assert.deepStrictEqual<unknown>(Connection.fromCookie(document.cookie), stored);

      // The next one.
      const again = willing();
      yield* Effect.gen(function* () {
        assert.deepStrictEqual<unknown>(yield* Connection.get, stored);
        yield* until("Connected");
        assert.deepStrictEqual(yield* Connection.get, connected);
      }).pipe(visit(Wallets.of([listed("one", again)])));
      assert.deepStrictEqual(asked(again), ["eth_accounts", "eth_chainId"]);
      assert.include(document.cookie, "theme=dark");
    }),
  );

  it.effect("keeps the cookie in step with the wallet, until the page closes", () =>
    Effect.gen(function* () {
      const { document, written } = browser({ connection: cookieOf(connected) });
      yield* page(document);
      const provider = willing();
      const read = () => Connection.fromCookie(document.cookie);
      const scope = yield* Scope.make();
      const services = yield* Connection.remembered().pipe(
        Layer.provide(Wallets.of([listed("one", provider)])),
        Layer.buildWithScope(scope),
      );
      yield* Effect.provide(until("Connected"), services);
      yield* turn;

      provider.emit("accountsChanged", [wire.bob]);
      yield* turn;
      assert.deepInclude(read(), { accounts: [bob], chainId: 1 });
      provider.emit("chainChanged", "0xa");
      yield* turn;
      assert.deepInclude(read(), { accounts: [bob], chainId: 10 });

      yield* Effect.provide(Connection.disconnect, services);
      yield* turn;
      assert.deepStrictEqual(read(), { _tag: "Disconnected", left: "one" });
      // Once: it does not come back by itself.
      assert.deepStrictEqual(asked(provider), ["eth_accounts", "eth_chainId"]);

      yield* Effect.provide(Connection.connect(listed("one", provider)), services);
      yield* turn;
      yield* Scope.close(scope, Exit.void);
      const { length } = written;
      provider.emit("accountsChanged", [wire.alice]);
      // nothing writes any more, whatever becomes of the state
      yield* Effect.provide(Connection.disconnect, services);
      assert.strictEqual((yield* Effect.provide(Connection.get, services))._tag, "Disconnected");
      yield* turn;
      assert.strictEqual(written.length, length);
      assert.deepInclude(read(), { accounts: [alice], wallet: "one" });
    }),
  );

  it.effect("goes on writing after a browser that refused the cookie once", () =>
    Effect.gen(function* () {
      const { document } = browser();
      let refuses = true;
      yield* page(
        Object.defineProperty({}, "cookie", {
          get: () => document.cookie,
          set: (text: string) => {
            if (refuses) throw new Error("The document is sandboxed.");
            document.cookie = text;
          },
        }),
      );
      yield* Effect.gen(function* () {
        yield* turn;
        assert.strictEqual(document.cookie, "");
        refuses = false;
        yield* Connection.connect(listed("one", willing()));
        yield* turn;
      }).pipe(visit(Wallets.of([])));
      assert.deepInclude(Connection.fromCookie(document.cookie), { wallet: "one" });
    }),
  );

  it.effect("writes and reads the cookie as its options say", () =>
    Effect.gen(function* () {
      const other = cookieOf({ ...connected, accounts: [bob] });
      const { document, written } = browser({ connection: other, wallet: cookieOf(connected) });
      yield* page(document);
      const options = {
        name: "wallet",
        maxAge: "30 days",
        path: "/app",
        domain: "example.com",
        secure: true,
        sameSite: "strict",
      } as const;
      yield* Effect.gen(function* () {
        assert.deepInclude(yield* Connection.get, { accounts: [alice] });
        yield* until("Connected");
        yield* turn;
      }).pipe(visit(Wallets.of([listed("one", willing())]), options));
      assert.strictEqual(written.at(-1), Connection.toCookie(connected, options));
      assert.include(document.cookie, `connection=${other}`);
    }),
  );

  it.effect("gives up a wallet that does not show up, after `reconnectTimeout`", () =>
    Effect.gen(function* () {
      const { document } = browser({ connection: cookieOf(connected) });
      yield* page(document);
      const { layer } = yield* announcing;
      yield* Effect.gen(function* () {
        yield* turn;
        yield* TestClock.adjust("4 seconds");
        assert.strictEqual((yield* Connection.get)._tag, "Reconnecting");
        yield* TestClock.adjust("1 second");
        yield* until("Disconnected");
        yield* turn;
      }).pipe(visit(layer, { reconnectTimeout: "5 seconds" }));
    }),
  );

  it.effect("is `Connection.layer()` where there is no document", () =>
    Effect.gen(function* () {
      const provider = willing();
      // The wallet a page runs inside, which `reconnect` would connect.
      const host = { ...listed("one", provider), host: true };
      const seen = Effect.gen(function* () {
        yield* turn;
        const before = yield* Connection.get;
        yield* Connection.connect(host);
        return [before, yield* Connection.get];
      });
      const remembered = yield* seen.pipe(visit(Wallets.of([host])));
      assert.deepStrictEqual(asked(provider), ["eth_requestAccounts", "eth_chainId"]);
      assert.deepStrictEqual(remembered, yield* seen.pipe(app({}, Wallets.of([host]))));
      assert.deepStrictEqual(remembered, [{ _tag: "Disconnected" }, { ...connected, host: true }]);
    }),
  );

  it.effect("connects in a frame that has no cookies", () =>
    Effect.gen(function* () {
      const refused = () => {
        throw new Error("The document is sandboxed and lacks the 'allow-same-origin' flag.");
      };
      yield* page(Object.defineProperty({}, "cookie", { get: refused, set: refused }));
      const wallet = listed("one", willing());
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Connection.get, { _tag: "Disconnected" });
        yield* Connection.connect(wallet);
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, connected);
      }).pipe(visit(Wallets.of([wallet])));
    }),
  );
});

describe("Connection.remembered, in two tabs", () => {
  /** A tab: the layer over these wallets, on the `document` of the test. */
  const tab = (...wallets: ReadonlyArray<Wallets.Wallet>) =>
    Effect.map(
      Layer.build(Connection.remembered().pipe(Layer.provideMerge(Wallets.of(wallets)))),
      (services) => ({
        run: <A, E>(effect: Effect.Effect<A, E, Connection.Connection>) =>
          Effect.andThen(Effect.tap(Effect.provide(effect, services), turn), Effect.void),
        state: Effect.provide(Connection.get, services),
      }),
    );
  const refusing = scripted({
    eth_requestAccounts: () => Effect.fail({ code: 4001, message: "No" }),
  });
  /** Two tabs connected to "one", each through a provider of its own, and what the next visit finds. */
  const both = Effect.gen(function* () {
    const { document } = browser({ connection: cookieOf(connected) });
    yield* page(document);
    const behind = willing();
    const first = yield* tab(listed("one", behind));
    yield* first.run(until("Connected"));
    const second = yield* tab(listed("one", willing()));
    yield* second.run(until("Connected"));
    return { behind, first, second, next: () => Connection.fromCookie(document.cookie) };
  });
  const two = listed("two", willing([wire.bob]));
  const foundTwo = { ...connected, _tag: "Reconnecting", wallet: "two", accounts: [bob] };

  it.effect("the wallet picked in one stays, whatever the wallet of the other says", () =>
    Effect.gen(function* () {
      const events = [
        ["accountsChanged", []],
        ["accountsChanged", [wire.bob]],
        ["chainChanged", "0xa"],
      ] as const;
      for (const [event, payload] of events) {
        yield* Effect.gen(function* () {
          const { behind, first, next, second } = yield* both;
          yield* second.run(Connection.connect(two));
          behind.emit(event, payload);
          yield* turn;
          // the tab itself follows its wallet
          assert.notDeepEqual(yield* first.state, connected);
          assert.deepStrictEqual<unknown>(next(), foundTwo);
        }).pipe(Effect.scoped);
      }
    }),
  );

  it.effect("the session of a phone ends in both, and the wallet that took its place stays", () =>
    Effect.gen(function* () {
      const { document } = browser({ connection: cookieOf(connected) });
      yield* page(document);
      const providers = [willing(), willing()] as const;
      const disconnect = Effect.sync(() => {
        for (const provider of providers) provider.emit("accountsChanged", []);
      });
      const [first, second] = yield* Effect.forEach(providers, (provider) =>
        tab({ ...listed("one", provider), disconnect }),
      );
      yield* first!.run(until("Connected"));
      yield* second!.run(until("Connected"));
      yield* second!.run(Connection.connect(two));
      assert.deepStrictEqual(yield* first!.state, { _tag: "Disconnected" });
      assert.deepStrictEqual<unknown>(Connection.fromCookie(document.cookie), foundTwo);
    }),
  );

  it.effect("a wallet refused in the tab that is behind takes nothing away", () =>
    Effect.gen(function* () {
      const { behind, first, next, second } = yield* both;
      yield* second.run(Connection.connect(two));
      const never = scripted({ eth_requestAccounts: () => Effect.never });
      yield* first.run(Effect.forkDetach(Connection.connect(listed("three", never))));
      assert.deepStrictEqual<unknown>(next(), { ...foundTwo, asked: "three" });
      yield* first.run(Connection.cancel);
      assert.deepStrictEqual<unknown>(next(), foundTwo);
      yield* first.run(Effect.exit(Connection.connect(listed("three", refusing))));
      assert.deepStrictEqual<unknown>(next(), foundTwo);
      behind.emit("chainChanged", "0xa");
      yield* turn;
      assert.deepStrictEqual<unknown>(next(), foundTwo);
    }),
  );

  it.effect("what the user does in the tab that is behind is written", () =>
    Effect.gen(function* () {
      const acts = [
        [Connection.disconnect, { _tag: "Disconnected", left: "one" }],
        [
          Connection.connect(listed("three", willing())),
          { ...connected, _tag: "Reconnecting", wallet: "three" },
        ],
      ] as const;
      for (const [act, found] of acts) {
        yield* Effect.gen(function* () {
          const { first, next, second } = yield* both;
          yield* second.run(Connection.connect(two));
          yield* first.run(act);
          assert.deepStrictEqual<unknown>(next(), found);
        }).pipe(Effect.scoped);
      }
    }),
  );

  it.effect("a wallet that both tabs have is followed by both", () =>
    Effect.gen(function* () {
      const { behind, next, second } = yield* both;
      behind.emit("chainChanged", "0xa");
      yield* turn;
      assert.deepInclude(next(), { wallet: "one", chainId: 10 });
      yield* second.run(Connection.disconnect);
      assert.deepStrictEqual(next(), { _tag: "Disconnected", left: "one" });
    }),
  );
});

describe("Connection.remembered: what another page did meanwhile", () => {
  /** A page with a window of its own: `show` brings it back as a browser does with "Back". */
  const open = (...wallets: ReadonlyArray<Wallets.Wallet>) =>
    Effect.gen(function* () {
      const window = new EventTarget();
      Object.assign(globalThis, { window: Object.assign(window, { parent: window }) });
      const services = yield* Layer.build(
        Connection.remembered().pipe(Layer.provideMerge(Wallets.of(wallets))),
      );
      Reflect.deleteProperty(globalThis, "window");
      const run = <A, E>(effect: Effect.Effect<A, E, Connection.Connection>) =>
        Effect.tap(Effect.provide(effect, services), turn);
      return {
        run,
        state: run(Connection.get),
        show: (persisted: boolean) =>
          Effect.andThen(
            Effect.sync(() =>
              window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted })),
            ),
            turn,
          ),
      };
    });
  const jar = Effect.gen(function* () {
    const { document } = browser({ connection: cookieOf(connected) });
    yield* page(document);
    return () => Connection.fromCookie(document.cookie);
  });
  const left = { _tag: "Disconnected", left: "one" } as const;

  /** A page that waits for a wallet which answers once it is woken. */
  const waiting = Effect.gen(function* () {
    const next = yield* jar;
    const awake = yield* Deferred.make<void>();
    const slow = scripted({
      eth_accounts: () => Effect.as(Deferred.await(awake), [wire.alice]),
      eth_chainId: gives("0x1"),
    });
    const first = yield* open(listed("one", slow));
    yield* TestClock.adjust("4 seconds");
    assert.deepStrictEqual(yield* first.state, { _tag: "Disconnected" });
    return { first, next, wake: Effect.andThen(Deferred.succeed(awake, undefined), turn) };
  });

  it.effect("a wallet that answers late is left, once its user left it in another tab", () =>
    Effect.gen(function* () {
      const { first, next, wake } = yield* waiting;
      const second = yield* open(listed("one", willing()));
      yield* second.run(until("Connected"));
      yield* second.run(Connection.disconnect);
      yield* wake;
      assert.deepStrictEqual(yield* first.state, { _tag: "Disconnected" });
      assert.deepStrictEqual(next(), left);
    }),
  );

  it.effect("it is left too for the one they picked there, and connected for the same one", () =>
    Effect.gen(function* () {
      for (const [wallet, tag] of [
        ["two", "Disconnected"],
        ["one", "Connected"],
      ] as const) {
        yield* Effect.gen(function* () {
          const { first, next, wake } = yield* waiting;
          const picked = listed(wallet, willing());
          const second = yield* open(picked);
          yield* second.run(Connection.connect(picked));
          yield* wake;
          assert.strictEqual((yield* first.state)._tag, tag);
          assert.deepInclude(next(), { wallet });
        }).pipe(Effect.scoped);
      }
    }),
  );

  it.effect("a page that comes back is disconnected, once its user left the wallet elsewhere", () =>
    Effect.gen(function* () {
      const next = yield* jar;
      const ended: Array<string> = [];
      const provider = willing();
      const first = yield* open({
        ...listed("one", provider),
        disconnect: Effect.sync(() => void ended.push("one")),
      });
      yield* first.run(until("Connected"));
      const second = yield* open(listed("one", willing()));
      yield* second.run(until("Connected"));
      yield* second.run(Connection.disconnect);
      yield* first.show(true);
      assert.deepStrictEqual(yield* first.state, left);
      const unsigned = yield* first.run(Effect.flip(Connection.session));
      assert.strictEqual(unsigned.reason._tag, "Disconnected");
      assert.deepStrictEqual(next(), left);
      // The other page had the wallet end what it kept open.
      assert.deepStrictEqual(ended, []);
      provider.emit("chainChanged", "0xa");
      yield* turn;
      assert.deepStrictEqual(yield* first.state, left);
      assert.deepStrictEqual(asked(provider), ["eth_accounts", "eth_chainId"]);
    }),
  );

  it.effect("or has the wallet they picked there, without a prompt", () =>
    Effect.gen(function* () {
      const next = yield* jar;
      const again = willing([wire.bob]);
      const first = yield* open(listed("one", willing()), listed("two", again));
      yield* first.run(until("Connected"));
      yield* first.run(Connection.connect(listed("one", willing())));
      const two = listed("two", willing([wire.bob]));
      const second = yield* open(two);
      yield* second.run(Connection.connect(two));
      yield* first.show(true);
      assert.deepInclude(yield* first.state, { _tag: "Connected", wallet: "two", accounts: [bob] });
      assert.deepStrictEqual(asked(again), ["eth_accounts", "eth_chainId"]);
      assert.deepInclude(next(), { wallet: "two" });
      // It goes on as any other page: what its user does is written.
      yield* first.run(Connection.disconnect);
      assert.deepStrictEqual(next(), { _tag: "Disconnected", left: "two" });
    }),
  );

  it.effect("or has it once the wallet that is still asked was given its time", () =>
    Effect.gen(function* () {
      yield* jar;
      const silent = scripted({ eth_accounts: () => Effect.never, eth_chainId: gives("0x1") });
      const two = listed("two", willing([wire.bob]));
      const first = yield* open(listed("one", silent), two);
      const second = yield* open(two);
      yield* second.run(Connection.connect(two));
      yield* first.show(true);
      assert.deepInclude(yield* first.state, { _tag: "Reconnecting", wallet: "two" });
      yield* TestClock.adjust("2 seconds");
      assert.deepInclude(yield* first.state, { _tag: "Connected", wallet: "two", accounts: [bob] });
    }),
  );

  it.effect("a page that comes back to the same wallet asks it nothing", () =>
    Effect.gen(function* () {
      yield* jar;
      const provider = willing();
      const first = yield* open(listed("one", provider));
      yield* first.run(until("Connected"));
      yield* first.show(true);
      // One that is shown for the first time has just read its cookie.
      yield* first.show(false);
      assert.deepStrictEqual(yield* first.state, connected);
      assert.deepStrictEqual(asked(provider), ["eth_accounts", "eth_chainId"]);
    }),
  );
});

describe("Connection.remembered: a wallet that is locked", () => {
  /** A wallet whose user locks it and unlocks it: locked, it has no account to give. */
  const locking = (locked: boolean) => {
    const state = { locked };
    const accounts = () => Effect.sync(() => (state.locked ? [] : [wire.alice]));
    const provider = scripted({
      eth_accounts: accounts,
      eth_requestAccounts: accounts,
      eth_chainId: gives("0x1"),
    });
    const set = (locked: boolean) =>
      Effect.andThen(
        Effect.sync(() => {
          state.locked = locked;
          provider.emit("accountsChanged", locked ? [] : [wire.alice]);
        }),
        turn,
      );
    return { lock: set(true), provider, unlock: set(false), wallet: listed("one", provider) };
  };
  const jar = Effect.gen(function* () {
    const { document } = browser({ connection: cookieOf(connected) });
    yield* page(document);
    return () => Connection.fromCookie(document.cookie);
  });
  const found = { ...connected, _tag: "Reconnecting" };
  const none = { _tag: "Disconnected" } as const;
  const build = (...wallets: ReadonlyArray<Wallets.Wallet>) =>
    Effect.map(
      Layer.build(Connection.remembered().pipe(Layer.provideMerge(Wallets.of(wallets)))),
      (services) => Effect.provide(services),
    );

  it.effect("as the page opens, is connected once it is unlocked, with no prompt", () =>
    Effect.gen(function* () {
      const next = yield* jar;
      const { provider, unlock, wallet } = locking(true);
      const run = yield* build(wallet);
      yield* turn;
      assert.deepStrictEqual(yield* run(Connection.get), none);
      yield* TestClock.adjust("1 hour");
      yield* unlock;
      assert.deepStrictEqual(yield* run(Connection.get), connected);
      assert.notInclude(asked(provider), "eth_requestAccounts");
      assert.deepStrictEqual<unknown>(next(), found);
    }),
  );

  it.effect("is connected too when it is unlocked the moment it was asked", () =>
    Effect.gen(function* () {
      yield* jar;
      const { unlock, wallet } = locking(true);
      const run = yield* build(wallet);
      yield* run(until("Disconnected"));
      yield* unlock;
      yield* turn;
      assert.deepStrictEqual(yield* run(Connection.get), connected);
    }),
  );

  it.effect("while the page is connected, is found again by an unlock, or by a reload", () =>
    Effect.gen(function* () {
      const next = yield* jar;
      const { lock, provider, unlock, wallet } = locking(false);
      yield* Effect.gen(function* () {
        const run = yield* build(wallet);
        // Connected by a click as well as by the reconnection.
        const click = Effect.asVoid(Connection.connect(wallet));
        for (const act of [Effect.asVoid(until("Connected")), click]) {
          yield* run(act);
          yield* lock;
          // An app may reconnect again meanwhile.
          assert.deepStrictEqual(yield* run(Connection.reconnect), none);
          assert.deepStrictEqual<unknown>(next(), found);
          yield* unlock;
          assert.deepStrictEqual(yield* run(Connection.get), connected);
        }
        yield* lock;
      }).pipe(Effect.scoped);
      assert.strictEqual(provider.listenerCount("accountsChanged"), 0);
      yield* unlock;
      const run = yield* build(wallet);
      yield* run(until("Connected"));
    }),
  );

  it.effect("is forgotten once its user disconnects, in this tab or in another", () =>
    Effect.gen(function* () {
      for (const here of [true, false]) {
        yield* Effect.gen(function* () {
          const next = yield* jar;
          const { lock, unlock, wallet } = locking(false);
          const first = yield* build(wallet);
          yield* first(until("Connected"));
          const second = yield* build(listed("one", willing()));
          yield* second(until("Connected"));
          yield* lock;
          yield* (here ? first : second)(Connection.disconnect);
          yield* turn;
          yield* unlock;
          assert.strictEqual((yield* first(Connection.get))._tag, "Disconnected");
          assert.deepStrictEqual(next(), { ...none, left: "one" });
        }).pipe(Effect.scoped);
      }
    }),
  );

  it.effect("is listened to no more once another one is picked", () =>
    Effect.gen(function* () {
      yield* jar;
      const { lock, provider, unlock, wallet } = locking(false);
      const run = yield* build(wallet);
      yield* run(until("Connected"));
      yield* lock;
      assert.strictEqual(provider.listenerCount("accountsChanged"), 1);
      yield* run(Connection.connect(listed("two", willing([wire.bob]))));
      assert.strictEqual(provider.listenerCount("accountsChanged"), 0);
      yield* unlock;
      assert.deepInclude(yield* run(Connection.get), { wallet: "two" });
    }),
  );
});
