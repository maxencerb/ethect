import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Layer, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Connection, Signer, Wallets } from "../../src/index.ts";
import { alice, asked, bob, gives, wallet as scripted, wire } from "../signer/wallet/scripted.ts";
import { announcing, app, listed, turn, until } from "./app.ts";

/** `document`, as far as a cookie goes: a jar, and every text it was given. */
const browser = (held: Record<string, string> = {}) => {
  const jar = new Map(Object.entries(held));
  const written: Array<string> = [];
  const document = {
    get cookie() {
      return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    },
    set cookie(text: string) {
      written.push(text);
      const [, name, value] = /^([^=]*)=([^;]*)/.exec(text)!;
      jar.set(name!, value!);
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

const connected = { status: "connected", wallet: "one", accounts: [alice], chainId: 1 } as const;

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
  const first = Connection.toCookie({ status: "disconnected" });
  const connecting = { status: "connecting", wallet: "one" } as const;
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
        `refused ${first}`,
        Connection.toCookie({ status: "disconnected" }, partitioned),
        Connection.toCookie(connecting, partitioned),
        Connection.toCookie(connected, partitioned),
      ]);
      // and finds it again
      const again = willing();
      yield* until("connected").pipe(visit(Wallets.of([listed("one", again)])));
      assert.deepStrictEqual(asked(again), ["eth_accounts", "eth_chainId"]);
    }),
  );

  it.effect("of its own site, writes the usual one", () =>
    Effect.gen(function* () {
      const written = yield* framed(() => true);
      yield* visits();
      assert.deepStrictEqual(written, [
        first,
        Connection.toCookie(connecting),
        Connection.toCookie(connected),
      ]);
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
          [{ status: "disconnected" } as const, connecting, connected].map(
            (state) => `refused ${Connection.toCookie(state, options)}`,
          ),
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
  const stored = { ...connected, status: "reconnecting" } as const;
  const none = { status: "disconnected" } as const;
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
        yield* until("connected");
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
          yield* until("disconnected");
          yield* turn;
        }).pipe(visit(wallets, { reconnectTimeout }));
        assert.deepStrictEqual<unknown>(held(), stored);
        // Written as the page opens, and not again: another tab may have changed it by then.
        assert.strictEqual(written.length, 1);
      }
      yield* until("connected").pipe(visit(Wallets.of([listed("one", willing())])));

      // The user picks another one, and says no: the first is still to be asked.
      yield* Effect.gen(function* () {
        yield* until("disconnected");
        const no = scripted({
          eth_requestAccounts: () => Effect.fail({ code: 4001, message: "No" }),
        });
        yield* Effect.exit(Connection.connect(listed("two", no)));
        yield* turn;
      }).pipe(visit(Wallets.of([listed("one", locked())])));
      assert.deepStrictEqual<unknown>(held(), stored);
    }),
  );

  it.effect("nothing, once the user or the wallet disconnected", () =>
    Effect.gen(function* () {
      const provider = willing();
      const ways = [
        [Connection.disconnect, { ...none, left: "one" }],
        [Effect.sync(() => provider.emit("accountsChanged", [])), none],
      ] as const;
      for (const [disconnects, left] of ways) {
        yield* Effect.gen(function* () {
          const { held } = yield* holding();
          yield* Effect.gen(function* () {
            yield* until("connected");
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
          yield* until("disconnected");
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
        yield* until("disconnected");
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
        assert.deepStrictEqual(yield* Connection.get, { status: "disconnected" });
        assert.deepStrictEqual(asked(provider), []);
        yield* Connection.connect(wallet);
        yield* turn;
      }).pipe(visit(Wallets.of([wallet])));
      const stored = { ...connected, status: "reconnecting" };
      assert.deepStrictEqual<unknown>(Connection.fromCookie(document.cookie), stored);

      // The next one.
      const again = willing();
      yield* Effect.gen(function* () {
        assert.deepStrictEqual<unknown>(yield* Connection.get, stored);
        yield* until("connected");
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
      yield* Effect.provide(until("connected"), services);
      yield* turn;

      provider.emit("accountsChanged", [wire.bob]);
      yield* turn;
      assert.deepInclude(read(), { accounts: [bob], chainId: 1 });
      provider.emit("chainChanged", "0xa");
      yield* turn;
      assert.deepInclude(read(), { accounts: [bob], chainId: 10 });

      yield* Effect.provide(Connection.disconnect, services);
      yield* turn;
      assert.deepStrictEqual(read(), { status: "disconnected", left: "one" });
      // Once: it does not come back by itself.
      assert.deepStrictEqual(asked(provider), ["eth_accounts", "eth_chainId"]);

      yield* Effect.provide(Connection.connect(listed("one", provider)), services);
      yield* turn;
      yield* Scope.close(scope, Exit.void);
      const { length } = written;
      provider.emit("accountsChanged", [wire.alice]);
      // nothing writes any more, whatever becomes of the state
      yield* Effect.provide(Connection.disconnect, services);
      assert.strictEqual((yield* Effect.provide(Connection.get, services)).status, "disconnected");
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
        yield* until("connected");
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
        assert.strictEqual((yield* Connection.get).status, "reconnecting");
        yield* TestClock.adjust("1 second");
        yield* until("disconnected");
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
      assert.deepStrictEqual(remembered, [
        { status: "disconnected" },
        { ...connected, host: true },
      ]);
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
        assert.deepStrictEqual(yield* Connection.get, { status: "disconnected" });
        yield* Connection.connect(wallet);
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, connected);
      }).pipe(visit(Wallets.of([wallet])));
    }),
  );
});
