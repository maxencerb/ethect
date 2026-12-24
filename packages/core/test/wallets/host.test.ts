import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Layer, Logger, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { type Address, Connection, Signer, Wallets } from "../../src/index.ts";
import type { MockProvider } from "../../src/testing.ts";
import {
  alice,
  asked,
  bob,
  gives,
  refuses,
  wallet as scripted,
} from "../signer/wallet/scripted.ts";
import { announcing, app, interrupted, listed, turn, watched } from "./app.ts";
import { extension as installed, page } from "./page.ts";

const disconnected: Connection.State = { status: "disconnected" };
const connecting: Connection.State = { status: "connecting", wallet: "host.wallet" };
const left: Connection.State = { status: "disconnected", left: "host.wallet" };

const connectedTo = (
  wallet: string,
  account: Address.Address = alice,
  hosted = wallet === "host.wallet",
): Connection.State => ({
  status: "connected",
  wallet,
  accounts: [account],
  chainId: 1,
  ...(hosted && { host: true }),
});

/** What storage held: a connection to the wallet `id`. */
const stored = (id: string): Connection.Reconnecting => ({
  status: "reconnecting",
  wallet: id,
  accounts: [bob],
  chainId: 1,
});

/** The wallet the page runs inside. */
const host = (
  provider: MockProvider.MockProvider,
  more: Partial<Wallets.Wallet> = {},
): Wallets.Wallet => ({ ...listed("host.wallet", provider), host: true, ...more });

/** A host this page was connected to before: it gives its account without a prompt. */
const known = () =>
  scripted({
    eth_accounts: gives([alice]),
    eth_requestAccounts: gives([alice]),
    eth_chainId: gives("0x1"),
  });

/** A host the page is new to: it gives an account once its user said yes, and none before. */
const fresh = (answer: Effect.Effect<unknown, unknown> = Effect.succeed([alice])) =>
  scripted({
    eth_accounts: gives([]),
    eth_requestAccounts: () => answer,
    eth_chainId: gives("0x1"),
  });

const refusal = Effect.fail({ code: 4001, message: "No" });

/** The wallet of an extension, which gives bob's account. */
const extension = () => {
  const provider = scripted({ eth_accounts: gives([bob]), eth_chainId: gives("0x1") });
  return { provider, wallet: listed("io.metamask", provider) };
};

describe("Connection.reconnect: a wallet that hosts the page", () => {
  it.effect("is connected on a first visit, without a prompt when it gives its accounts", () => {
    const provider = known();
    return Effect.gen(function* () {
      const states = yield* watched;
      assert.deepStrictEqual(yield* Connection.reconnect, connectedTo("host.wallet"));
      yield* turn;
      // connecting from the start: an app shows no list of wallets meanwhile
      assert.deepStrictEqual(states, [disconnected, connecting, connectedTo("host.wallet")]);
      assert.deepStrictEqual(asked(provider), ["eth_accounts", "eth_chainId"]);
      assert.strictEqual(provider.listenerCount("accountsChanged"), 1);
    }).pipe(app(undefined, Wallets.of([host(provider)])));
  });

  it.effect("prompts when it has no account to give, for as long as its user takes", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<unknown>();
      const provider = fresh(Deferred.await(answer));
      yield* Effect.gen(function* () {
        const states = yield* watched;
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("5 minutes");
        assert.isUndefined(opening.pollUnsafe());
        assert.deepStrictEqual(yield* Connection.get, connecting);
        yield* Deferred.succeed(answer, [alice]);
        assert.deepStrictEqual(yield* Fiber.join(opening), connectedTo("host.wallet"));
        yield* turn;
        assert.deepStrictEqual(states, [disconnected, connecting, connectedTo("host.wallet")]);
        assert.deepStrictEqual(asked(provider), [
          "eth_accounts",
          "eth_requestAccounts",
          "eth_chainId",
        ]);
      }).pipe(app(undefined, Wallets.of([host(provider)])));
    }),
  );

  it.effect("prompts a wallet that answers eth_accounts with 4100", () => {
    const provider = scripted({
      eth_accounts: refuses(4100),
      eth_requestAccounts: gives([alice]),
      eth_chainId: gives("0x1"),
    });
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* Connection.reconnect, connectedTo("host.wallet"));
    }).pipe(app(undefined, Wallets.of([host(provider)])));
  });

  it.effect("is left when its user refuses: neither this page nor the next one asks again", () => {
    const provider = fresh(refusal);
    return Effect.gen(function* () {
      const state = yield* Effect.gen(function* () {
        const states = yield* watched;
        const state = yield* Connection.reconnect;
        yield* turn;
        assert.deepStrictEqual(states, [disconnected, connecting, left]);
        assert.deepStrictEqual(yield* Connection.reconnect, left);
        return state;
      }).pipe(app(undefined, Wallets.of([host(provider)])));
      const cookie = Connection.toCookie(state);
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Connection.reconnect, left);
      }).pipe(app({ initial: Connection.fromCookie(cookie) }, Wallets.of([host(provider)])));
      assert.deepStrictEqual(asked(provider), ["eth_accounts", "eth_requestAccounts"]);
    });
  });

  it.effect("stays left after a disconnect, until the user connects it", () => {
    const provider = known();
    const wallet = host(provider);
    return Effect.gen(function* () {
      yield* Connection.reconnect;
      yield* Connection.disconnect;
      assert.deepStrictEqual(yield* Connection.get, left);
      assert.deepStrictEqual(yield* Connection.reconnect, left);
      // disconnecting again changes nothing
      yield* Connection.disconnect;
      assert.deepStrictEqual(yield* Connection.get, left);
      assert.strictEqual(asked(provider).length, 2);
      // a click: nothing is left any more
      assert.deepStrictEqual(yield* Connection.connect(wallet), connectedTo("host.wallet"));
      assert.deepStrictEqual(yield* Connection.get, connectedTo("host.wallet"));
      assert.notProperty(JSON.parse(Connection.toJson(yield* Connection.get)), "left");
    }).pipe(app(undefined, Wallets.of([wallet])));
  });

  it.effect("is connected when the wallet the user left is another one, gone since", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Connection.reconnect, connectedTo("host.wallet"));
    }).pipe(
      app(
        { initial: { status: "disconnected", left: "wallet.uninstalled" } },
        Wallets.of([host(known())]),
      ),
    ),
  );

  it.effect("goes before the remembered wallet, which is asked nothing", () => {
    const metamask = extension();
    return Effect.gen(function* () {
      const states = yield* watched;
      assert.deepStrictEqual(yield* Connection.reconnect, connectedTo("host.wallet"));
      yield* turn;
      assert.deepStrictEqual(states, [
        stored("io.metamask"),
        { ...connecting, replaces: stored("io.metamask") },
        connectedTo("host.wallet"),
      ]);
      assert.deepStrictEqual(asked(metamask.provider), []);
    }).pipe(app({ initial: stored("io.metamask") }, Wallets.of([metamask.wallet, host(known())])));
  });

  it.effect("leaves its place to the remembered wallet when it fails, or never answers", () =>
    Effect.gen(function* () {
      const failing = [
        host(scripted({ eth_accounts: refuses(-32603) })),
        host(known(), {
          provider: Effect.fail(
            new Signer.Error({ reason: { _tag: "Unknown" }, message: "No parent" }),
          ),
        }),
        host(known(), { provider: Effect.die("a broken source") }),
        host(known(), { provider: Effect.never }),
        host(scripted({ eth_accounts: () => Effect.never })),
      ];
      for (const wallet of failing) {
        const metamask = extension();
        yield* Effect.gen(function* () {
          const states = yield* watched;
          const opening = yield* Effect.forkChild(Connection.reconnect);
          yield* TestClock.adjust("2 seconds");
          const state = yield* Fiber.join(opening);
          assert.deepStrictEqual(state, connectedTo("io.metamask", bob));
          yield* turn;
          assert.deepStrictEqual(states, [
            stored("io.metamask"),
            { ...connecting, replaces: stored("io.metamask") },
            stored("io.metamask"),
            state,
          ]);
        }).pipe(app({ initial: stored("io.metamask") }, Wallets.of([wallet, metamask.wallet])));
      }
    }),
  );

  it.effect("leaves the page disconnected when it never answers, and nothing is remembered", () =>
    Effect.gen(function* () {
      const states = yield* watched;
      const opening = yield* Effect.forkChild(Connection.reconnect);
      yield* TestClock.adjust("1999 millis");
      assert.isUndefined(opening.pollUnsafe());
      yield* TestClock.adjust("1 millis");
      assert.deepStrictEqual(yield* Fiber.join(opening), disconnected);
      yield* turn;
      assert.deepStrictEqual(states, [disconnected, connecting, disconnected]);
    }).pipe(app(undefined, Wallets.of([host(known(), { provider: Effect.never })]))),
  );

  it.effect("stays reconnecting while it is the remembered wallet, and prompts if it must", () =>
    Effect.gen(function* () {
      const remembered = stored("host.wallet");
      const opened = (provider: MockProvider.MockProvider) =>
        Effect.gen(function* () {
          const states = yield* watched;
          yield* Connection.reconnect;
          yield* turn;
          return states;
        }).pipe(app({ initial: remembered }, Wallets.of([host(provider)])));
      // the account on screen does not go away for a moment
      assert.deepStrictEqual(yield* opened(known()), [remembered, connectedTo("host.wallet")]);
      // the user took the permission away since
      assert.deepStrictEqual(yield* opened(fresh()), [
        remembered,
        connecting,
        connectedTo("host.wallet"),
      ]);
      assert.deepStrictEqual(yield* opened(fresh(refusal)), [remembered, connecting, left]);
      const broken = fresh(Effect.fail({ code: -32603, message: "broken" }));
      assert.deepStrictEqual(yield* opened(broken), [remembered, connecting, disconnected]);
    }),
  );

  it.effect("is tried once for all who ask at once, and goes on when one gives up", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<unknown>();
      const provider = fresh(Deferred.await(answer));
      yield* Effect.gen(function* () {
        // a component mounted twice
        const first = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        yield* Fiber.interrupt(first);
        const second = yield* Effect.forkChild(Connection.reconnect);
        const third = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        yield* Deferred.succeed(answer, [alice]);
        assert.deepStrictEqual(yield* Fiber.join(second), connectedTo("host.wallet"));
        assert.deepStrictEqual(yield* Fiber.join(third), connectedTo("host.wallet"));
        assert.strictEqual(asked(provider).length, 3);
      }).pipe(app(undefined, Wallets.of([host(provider)])));
    }),
  );

  it.effect("is given up when the user disconnects while it prompts, and is left", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<unknown>();
      const provider = fresh(Deferred.await(answer));
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        yield* Connection.disconnect;
        assert.deepStrictEqual(yield* Fiber.join(opening), left);
        // the user says yes after all: it is not heard
        yield* Deferred.succeed(answer, [alice]);
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, left);
        assert.strictEqual(provider.listenerCount("accountsChanged"), 0);
      }).pipe(app(undefined, Wallets.of([host(provider)])));
    }),
  );

  it.effect("is given up when the user connects another wallet while it prompts", () => {
    const picked = scripted({ eth_requestAccounts: gives([bob]), eth_chainId: gives("0x1") });
    return Effect.gen(function* () {
      const opening = yield* Effect.forkChild(Connection.reconnect);
      yield* turn;
      yield* Connection.connect(listed("picked.wallet", picked));
      // it had nothing more to do: the wallet the user picked was being asked by then
      assert.deepStrictEqual(yield* Fiber.join(opening), {
        status: "connecting",
        wallet: "picked.wallet",
      });
      assert.deepStrictEqual(yield* Connection.get, connectedTo("picked.wallet", bob));
    }).pipe(app(undefined, Wallets.of([host(fresh(Effect.never))])));
  });

  it.effect("is given up when the scope closes while it prompts", () =>
    Effect.gen(function* () {
      const provider = fresh(Effect.never);
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(
        Connection.layer().pipe(Layer.provide(Wallets.of([host(provider)]))),
        scope,
      );
      const opening = yield* Effect.forkChild(Effect.provide(Connection.reconnect, context));
      yield* turn;
      assert.deepStrictEqual(yield* Effect.provide(Connection.get, context), connecting);
      yield* Scope.close(scope, Exit.void);
      yield* turn;
      // whoever waits is let go, and nothing listens to the wallet
      assert.isTrue(interrupted(opening));
      assert.strictEqual(provider.listenerCount("accountsChanged"), 0);
    }),
  );

  it.effect("gives its provider once, silent first and then asked", () =>
    Effect.gen(function* () {
      for (const initial of [disconnected, stored("host.wallet")]) {
        const provider = fresh();
        let taken = 0;
        const wallet = host(provider, {
          provider: Effect.sync(() => {
            taken++;
            return provider;
          }),
        });
        assert.deepStrictEqual(
          yield* Connection.reconnect.pipe(app({ initial }, Wallets.of([wallet]))),
          connectedTo("host.wallet"),
        );
        assert.strictEqual(taken, 1);
      }
    }),
  );

  it.effect("has as long to say its chain, once its user said yes", () => {
    const provider = scripted({
      eth_accounts: gives([]),
      eth_requestAccounts: gives([alice]),
      eth_chainId: () => Effect.never,
    });
    return Effect.gen(function* () {
      const opening = yield* Effect.forkChild(Connection.reconnect);
      yield* TestClock.adjust("2 seconds");
      assert.deepStrictEqual(yield* Fiber.join(opening), disconnected);
    }).pipe(app(undefined, Wallets.of([host(provider)])));
  });

  it.effect("is connecting before the page that opened goes on", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(Connection.reconnect, { startImmediately: true });
      assert.deepStrictEqual(yield* Connection.get, connecting);
    }).pipe(app(undefined, Wallets.of([host(fresh())]))),
  );

  it.effect("lets whoever asks go when the layer is closed", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(
        Connection.layer().pipe(Layer.provide(Wallets.of([host(known())]))),
        scope,
      );
      yield* Scope.close(scope, Exit.void);
      for (const asking of [Connection.reconnect, Connection.disconnect]) {
        const fiber = yield* Effect.forkChild(Effect.provide(asking, context));
        yield* turn;
        assert.isDefined(fiber.pollUnsafe());
      }
    }),
  );
});

describe("Connection.reconnect: a host whose id changes", () => {
  // the wallet of an app that gives `window.ethereum` first, and announces it once it has loaded
  const rainbow = installed("me.rainbow", "Rainbow");
  const opened = Effect.gen(function* () {
    const window = yield* page;
    Object.assign(window, { ReactNativeWebView: {} });
    return window;
  });
  const cases = { refuses: refusal, disconnects: Effect.succeed([alice]) };

  for (const [name, answer] of Object.entries(cases)) {
    it.effect(`is not asked again once its user ${name}: here, or on the next visit`, () =>
      Effect.gen(function* () {
        const window = yield* opened;
        const provider = fresh(answer);
        window.ethereum = provider;
        const cookie = yield* Effect.gen(function* () {
          yield* Connection.reconnect;
          yield* Connection.disconnect;
          const state = yield* Connection.get;
          assert.deepStrictEqual(state, { status: "disconnected", left: "injected" });
          window.install({ ...rainbow, provider });
          yield* turn;
          assert.deepStrictEqual(yield* Connection.reconnect, state);
          return Connection.toCookie(state);
        }).pipe(app(undefined, Wallets.browser));
        const before = asked(provider).length;
        const next = Connection.reconnect.pipe(
          app({ initial: Connection.fromCookie(cookie) }, Wallets.browser),
        );
        assert.deepStrictEqual(yield* next, { status: "disconnected", left: "injected" });
        assert.strictEqual(asked(provider).length, before);
      }),
    );
  }

  it.effect("is not asked by the page that opens before it says its name", () =>
    Effect.gen(function* () {
      const window = yield* opened;
      const provider = fresh();
      window.ethereum = provider;
      const initial: Connection.State = { status: "disconnected", left: "me.rainbow" };
      assert.deepStrictEqual(
        yield* Connection.reconnect.pipe(app({ initial }, Wallets.browser)),
        initial,
      );
      assert.deepStrictEqual(asked(provider), []);
    }),
  );
});

describe("Connection.reconnect: a user who does something meanwhile", () => {
  const picked = (answer: Effect.Effect<unknown, unknown> = Effect.succeed([bob])) =>
    listed("picked.wallet", fresh(answer));

  /** The remembered wallet is waited for, the user acts, then the host shows up. */
  const late = (act: Effect.Effect<unknown, unknown, Connection.Connection>) =>
    Effect.gen(function* () {
      const source = yield* announcing;
      const provider = known();
      return yield* Effect.gen(function* () {
        yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("500 millis");
        const click = yield* Effect.forkChild(act);
        yield* turn;
        yield* source.announce(host(provider));
        yield* turn;
        assert.isFalse(interrupted(click));
        assert.deepStrictEqual(asked(provider), []);
        return yield* Connection.get;
      }).pipe(app({ initial: stored("io.metamask") }, source.layer));
    });

  it.effect("keeps what they did when a host shows up during the wait", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* late(Connection.connect(picked())),
        connectedTo("picked.wallet", bob),
      );
      assert.deepStrictEqual(yield* late(Connection.connect(picked(Effect.never))), {
        status: "connecting",
        wallet: "picked.wallet",
        replaces: stored("io.metamask"),
      });
      assert.deepStrictEqual(yield* late(Connection.disconnect), {
        status: "disconnected",
        left: "io.metamask",
      });
    }),
  );

  it.effect("keeps the wallet they connect at the moment the page opens", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(Connection.reconnect, { startImmediately: true });
      yield* Effect.forkChild(Connection.connect(picked()), { startImmediately: true });
      yield* turn;
      assert.deepStrictEqual(yield* Connection.get, connectedTo("picked.wallet", bob));
    }).pipe(app(undefined, Wallets.of([host(known())]))),
  );

  it.effect("takes no host by itself any more, when it runs again as well", () =>
    Effect.gen(function* () {
      const source = yield* announcing;
      const provider = known();
      yield* Effect.gen(function* () {
        yield* Connection.reconnect;
        yield* Connection.connect(picked());
        yield* Connection.disconnect;
        // a component mounted again
        const state = yield* Connection.reconnect;
        assert.deepStrictEqual(state, { status: "disconnected", left: "picked.wallet" });
        yield* source.announce(host(provider));
        yield* turn;
        assert.deepStrictEqual(yield* Connection.reconnect, state);
        assert.deepStrictEqual(asked(provider), []);
      }).pipe(app(undefined, source.layer));
    }),
  );

  // The remembered wallet was asked, and answers after the user acted.
  const acts = {
    "connected another wallet": {
      act: Effect.asVoid(Effect.exit(Connection.connect(picked()))),
      ends: () => connectedTo("picked.wallet", bob),
      stays: false,
    },
    "is asked by another wallet": {
      act: Effect.asVoid(Effect.exit(Connection.connect(picked(Effect.never)))),
      // it is connected behind the prompt, for a user who will refuse
      ends: (id: string, gave: boolean, hosted: boolean) => ({
        status: "connecting",
        wallet: "picked.wallet",
        ...(gave && { replaces: connectedTo(id, alice, hosted) as Connection.Connected }),
      }),
      stays: true,
    },
    "refused another wallet": {
      act: Effect.asVoid(Effect.exit(Connection.connect(picked(refusal)))),
      // the remembered wallet is what they are left with, when it has an account
      ends: (id: string, gave: boolean, hosted: boolean) =>
        gave ? connectedTo(id, alice, hosted) : disconnected,
      stays: true,
    },
    disconnected: {
      act: Connection.disconnect,
      ends: (id: string) => ({ status: "disconnected", left: id }) as const,
      stays: false,
    },
  } as const satisfies Record<
    string,
    {
      readonly act: Effect.Effect<void, never, Connection.Connection>;
      readonly ends: (id: string, gave: boolean, hosted: boolean) => Connection.State;
      /** Whether the remembered wallet is connected all the same. */
      readonly stays: boolean;
    }
  >;

  for (const [name, { act, ends, stays }] of Object.entries(acts)) {
    it.effect(`leaves a user who ${name} while the remembered wallet answers`, () =>
      Effect.gen(function* () {
        for (const hosting of [true, false]) {
          for (const accounts of [[alice], []]) {
            const answer = yield* Deferred.make<unknown>();
            const provider = scripted({
              eth_accounts: () => Deferred.await(answer),
              eth_requestAccounts: gives([alice]),
              eth_chainId: gives("0x1"),
            });
            const wallet = host(provider, { host: hosting });
            yield* Effect.gen(function* () {
              yield* Effect.forkChild(Connection.reconnect);
              yield* turn;
              assert.deepStrictEqual(asked(provider), ["eth_accounts"]);
              yield* Effect.forkChild(act);
              yield* turn;
              yield* Deferred.succeed(answer, accounts);
              yield* turn;
              const state = yield* Connection.get;
              assert.deepStrictEqual(state, ends("host.wallet", accounts.length > 0, hosting));
              // nobody who acted gets a prompt they did not ask for
              assert.notInclude(asked(provider), "eth_requestAccounts");
              assert.strictEqual(
                provider.listenerCount("accountsChanged"),
                stays && accounts.length > 0 ? 1 : 0,
              );
            }).pipe(app({ initial: stored("host.wallet") }, Wallets.of([wallet])));
          }
        }
      }),
    );
  }

  it.effect("is not followed by a late host, when they acted while it was answering", () =>
    Effect.gen(function* () {
      const source = yield* announcing;
      const answer = yield* Deferred.make<unknown>();
      const provider = known();
      const remembered = scripted({ eth_accounts: () => Deferred.await(answer) });
      yield* source.announce(listed("io.metamask", remembered));
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        yield* Connection.disconnect;
        yield* Deferred.succeed(answer, []);
        yield* Fiber.join(opening);
        yield* source.announce(host(provider));
        yield* turn;
        assert.deepStrictEqual(asked(provider), []);
      }).pipe(app({ initial: stored("io.metamask") }, source.layer));
    }),
  );

  it.effect("stays left in the cookie while they are asked by a click", () =>
    Effect.gen(function* () {
      const click = yield* Effect.forkChild(Connection.connect(picked(Effect.never)));
      yield* turn;
      const state = yield* Connection.get;
      assert.deepStrictEqual(state, {
        status: "connecting",
        wallet: "picked.wallet",
        left: "host.wallet",
      });
      // the page is loaded again with the prompt open
      assert.deepStrictEqual(Connection.fromCookie(Connection.toCookie(state)), {
        ...left,
        asked: "picked.wallet",
      });
      yield* Fiber.interrupt(click);
      assert.deepStrictEqual(yield* Connection.get, left);
    }).pipe(app({ initial: left })),
  );
});

describe("Connection.reconnect: a remembered wallet that breaks", () => {
  it.effect("leaves the page disconnected", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Connection.reconnect, disconnected);
      assert.deepStrictEqual(yield* Connection.get, disconnected);
    }).pipe(
      app(
        { initial: stored("broken") },
        Wallets.of([{ id: "broken", name: "Broken", provider: Effect.die("a broken wallet") }]),
      ),
    ),
  );
});

describe("Connection.reconnect: a remembered host", () => {
  const remembered: Connection.Reconnecting = { ...stored("host.wallet"), host: true };

  it.effect("is in the cookie as such, so that a page open elsewhere does not wait for it", () =>
    Effect.gen(function* () {
      const cookie = yield* Effect.gen(function* () {
        return Connection.toCookie(yield* Connection.reconnect);
      }).pipe(app(undefined, Wallets.of([host(known())])));
      const initial = Connection.fromCookie(cookie);
      assert.deepStrictEqual(initial, { ...remembered, accounts: [alice] });
      // a tab, whose list may still grow: no clock moves
      const source = yield* announcing;
      yield* source.announce(extension().wallet);
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Connection.reconnect, disconnected);
        yield* source.announce(host(known()));
        yield* turn;
        // it did come: taken like any host that is late
        assert.deepStrictEqual(yield* Connection.get, connectedTo("host.wallet"));
      }).pipe(app({ initial }, source.layer));
    }),
  );

  it.effect("is asked where it is in the list, without a prompt", () => {
    const provider = known();
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* Connection.reconnect, connectedTo("host.wallet"));
      assert.deepStrictEqual(asked(provider), ["eth_accounts", "eth_chainId"]);
    }).pipe(app({ initial: remembered }, Wallets.of([host(provider)])));
  });

  it.effect("gives its place to another host, and is not waited for when that one fails", () =>
    Effect.gen(function* () {
      const other: Wallets.Wallet = {
        ...listed("other.wallet", scripted({ eth_accounts: refuses(-32603) })),
        host: true,
      };
      const source = yield* announcing;
      yield* source.announce(other);
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Connection.reconnect, disconnected);
      }).pipe(app({ initial: remembered }, source.layer));
    }),
  );
});

describe("Connection.reconnect: a host that does not connect", () => {
  const secret = "0xSecretSecret";
  const asks = (wallet: Wallets.Wallet, initial?: Connection.State) =>
    Effect.gen(function* () {
      const logged: Array<unknown> = [];
      const logger = Logger.make(({ logLevel, message }) => {
        if (logLevel === "Warn") logged.push(...[message].flat());
      });
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("10 seconds");
        yield* Fiber.join(opening);
        assert.strictEqual((yield* Connection.get).status, "disconnected");
      }).pipe(
        app(initial && { initial }, Wallets.of([wallet])),
        Effect.provide(Logger.layer([logger])),
      );
      return logged;
    });
  const says = (why: string) => [
    `host.wallet, the wallet around the page, did not connect: ${why}`,
  ];

  for (const [name, initial] of [
    ["on a first visit", undefined],
    ["on the next one", { ...stored("host.wallet"), host: true }],
  ] as const) {
    it.effect(`is one warning, with why and nothing it answered: ${name}`, () =>
      Effect.gen(function* () {
        const failing = scripted({ eth_accounts: refuses(-32603, "No page") });
        assert.deepStrictEqual(
          yield* asks(host(failing), initial),
          says("The wallet could not connect: No page"),
        );
        assert.deepStrictEqual(
          yield* asks(host(scripted({ eth_accounts: gives([secret]) })), initial),
          says("it answered eth_accounts in a shape that cannot be read"),
        );
        assert.deepStrictEqual(
          yield* asks(host(scripted({ eth_accounts: () => Effect.never })), initial),
          says("it did not answer in time"),
        );
        const broken = yield* asks(host(known(), { provider: Effect.die("broken") }), initial);
        assert.deepStrictEqual(broken, [
          "The wallet host.wallet broke when it was asked",
          "broken",
        ]);
      }),
    );

    it.effect(`is no warning when its user refuses, or left it: ${name}`, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* asks(host(fresh(refusal)), initial), []);
        assert.deepStrictEqual(yield* asks(host(known()), left), []);
      }),
    );
  }
});

describe("Connection.reconnect: a host that shows up late", () => {
  it.effect("is connected when it does, though the reconnection has ended", () =>
    Effect.gen(function* () {
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        // no clock moves: a page with no host waits for none
        assert.deepStrictEqual(yield* Connection.reconnect, disconnected);
        yield* TestClock.adjust("1 minute");
        yield* source.announce(extension().wallet);
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, disconnected);
        yield* source.announce(host(known()));
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, connectedTo("host.wallet"));
      }).pipe(app(undefined, source.layer));
    }),
  );

  it.effect("is taken before the remembered wallet that is still waited for", () =>
    Effect.gen(function* () {
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("1 second");
        yield* source.announce(host(known()));
        assert.deepStrictEqual(yield* Fiber.join(opening), connectedTo("host.wallet"));
      }).pipe(app({ initial: stored("io.metamask") }, source.layer));
    }),
  );

  it.effect("is connected after the remembered wallet was given up", () =>
    Effect.gen(function* () {
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("2 seconds");
        assert.deepStrictEqual(yield* Fiber.join(opening), disconnected);
        yield* source.announce(host(known()));
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, connectedTo("host.wallet"));
      }).pipe(app({ initial: stored("io.metamask") }, source.layer));
    }),
  );

  it.effect("is left alone when the user left it, or did something since", () =>
    Effect.gen(function* () {
      const metamask = extension();
      const refusing = listed("io.rabby", scripted({ eth_requestAccounts: () => refusal }));
      const cases: ReadonlyArray<{
        readonly initial: Connection.State;
        readonly act: Effect.Effect<unknown, never, Connection.Connection>;
        readonly ends: Connection.State;
      }> = [
        { initial: left, act: Effect.void, ends: left },
        {
          initial: disconnected,
          act: Effect.exit(Connection.connect(refusing)),
          ends: disconnected,
        },
        { initial: disconnected, act: Connection.disconnect, ends: disconnected },
        {
          initial: stored("io.metamask"),
          act: Effect.void,
          ends: connectedTo("io.metamask", bob),
        },
      ];
      for (const { initial, act, ends } of cases) {
        const source = yield* announcing;
        const provider = known();
        yield* source.announce(metamask.wallet);
        yield* Effect.gen(function* () {
          yield* Connection.reconnect;
          yield* act;
          yield* source.announce(host(provider));
          yield* turn;
          assert.deepStrictEqual(yield* Connection.get, ends);
          assert.deepStrictEqual(asked(provider), []);
        }).pipe(app({ initial }, source.layer));
      }
    }),
  );
});

describe("Connection.reconnect: a host that takes long to answer", () => {
  /** A host that says nothing until `wake`, and prompts then when its page is new to it. */
  const slow = Effect.map(Deferred.make<void>(), (awake) => {
    const after = (answer: unknown) => () => Effect.as(Deferred.await(awake), answer);
    return {
      wake: Effect.andThen(Deferred.succeed(awake, undefined), turn),
      known: scripted({ eth_accounts: after([alice]), eth_chainId: gives("0x1") }),
      fresh: (answer: Effect.Effect<unknown, unknown>) =>
        scripted({
          eth_accounts: after([]),
          eth_requestAccounts: () => answer,
          eth_chainId: gives("0x1"),
        }),
    };
  });

  it.effect("is connected when it answers, and the page is shown nothing until then", () =>
    Effect.gen(function* () {
      const { known, wake } = yield* slow;
      yield* Effect.gen(function* () {
        const states = yield* watched;
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("2 seconds");
        assert.deepStrictEqual(yield* Fiber.join(opening), disconnected);
        yield* TestClock.adjust("1 hour");
        assert.deepStrictEqual(states, [disconnected, connecting, disconnected]);
        yield* wake;
        assert.deepStrictEqual(states.slice(3), [connecting, connectedTo("host.wallet")]);
      }).pipe(app(undefined, Wallets.of([host(known)])));
    }),
  );

  it.effect("is connected when it showed up late as well", () =>
    Effect.gen(function* () {
      const { known, wake } = yield* slow;
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        yield* Connection.reconnect;
        yield* source.announce(host(known));
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, connecting);
        yield* TestClock.adjust("2 seconds");
        assert.deepStrictEqual(yield* Connection.get, disconnected);
        yield* wake;
        assert.deepStrictEqual(yield* Connection.get, connectedTo("host.wallet"));
      }).pipe(app(undefined, source.layer));
    }),
  );

  it.effect("prompts once when it has no account to give, and is not asked again", () =>
    Effect.gen(function* () {
      const failing = [refusal, Effect.fail({ code: -32603, message: "It broke" })];
      for (const answer of failing) {
        for (const isLate of [true, false]) {
          const { fresh, wake } = yield* slow;
          const provider = fresh(answer);
          yield* Effect.gen(function* () {
            const opening = yield* Effect.forkChild(Connection.reconnect);
            yield* TestClock.adjust(isLate ? "2 seconds" : "1 second");
            yield* wake;
            yield* Fiber.join(opening);
            yield* TestClock.adjust("1 hour");
            assert.strictEqual((yield* Connection.get).status, "disconnected");
            assert.strictEqual(
              asked(provider).filter((method) => method === "eth_requestAccounts").length,
              1,
            );
          }).pipe(app(undefined, Wallets.of([host(provider)])));
        }
      }
    }),
  );

  it.effect("prompts once when it answers during another reconnection", () =>
    Effect.gen(function* () {
      const { fresh, wake } = yield* slow;
      const provider = fresh(Effect.succeed([alice]));
      yield* Effect.gen(function* () {
        const before = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(before);
        const states = yield* watched;
        const again = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("1 second");
        yield* wake;
        assert.deepStrictEqual(yield* Fiber.join(again), connectedTo("host.wallet"));
        yield* TestClock.adjust("1 hour");
        assert.deepStrictEqual(states, [disconnected, connecting, connectedTo("host.wallet")]);
        assert.strictEqual(
          asked(provider).filter((method) => method === "eth_requestAccounts").length,
          1,
        );
      }).pipe(app(undefined, Wallets.of([host(provider)])));
    }),
  );

  it.effect("is waited for by the last reconnection alone", () =>
    Effect.gen(function* () {
      const { fresh, wake } = yield* slow;
      const provider = fresh(Effect.succeed([alice]));
      yield* Effect.gen(function* () {
        for (let run = 0; run < 3; run++) {
          const opening = yield* Effect.forkChild(Connection.reconnect);
          yield* TestClock.adjust("2 seconds");
          assert.deepStrictEqual(yield* Fiber.join(opening), disconnected);
        }
        yield* wake;
        assert.deepStrictEqual(yield* Connection.get, connectedTo("host.wallet"));
        assert.strictEqual(
          asked(provider).filter((method) => method === "eth_requestAccounts").length,
          1,
        );
      }).pipe(app(undefined, Wallets.of([host(provider)])));
    }),
  );
});

describe("Wallet.cancel: what a wallet shows for a connection", () => {
  /** A wallet that shows a code, and what happened to it. Its user answers when a test says so. */
  const phone = (giving: Effect.Effect<void> = Effect.void) =>
    Effect.gen(function* () {
      const events: Array<string> = [];
      const note = (event: string) => Effect.sync(() => void events.push(event));
      const answer = yield* Deferred.make<ReadonlyArray<Address.Address>>();
      const provider = scripted({
        eth_accounts: gives([]),
        eth_requestAccounts: () => Effect.andThen(note("shown"), Deferred.await(answer)),
        eth_chainId: gives("0x1"),
      });
      const wallet: Wallets.Wallet = {
        ...listed("phone", provider),
        cancel: Effect.andThen(note("cancel"), giving),
        disconnect: note("disconnect"),
      };
      return { events, wallet, approve: Deferred.succeed(answer, [alice]) };
    });

  it.effect("is given up when the connection is interrupted, and who did it does not wait", () =>
    Effect.gen(function* () {
      const { events, wallet } = yield* phone(Effect.never);
      yield* Effect.gen(function* () {
        const click = yield* Effect.forkChild(Connection.connect(wallet));
        yield* turn;
        assert.deepStrictEqual(events, ["shown"]);
        yield* Fiber.interrupt(click);
        yield* turn;
        assert.deepStrictEqual(events, ["shown", "cancel"]);
        assert.deepStrictEqual(yield* Connection.get, disconnected);
        // another wallet is not held by it
        yield* Connection.connect(host(known()));
      }).pipe(app());
    }),
  );

  it.effect("is given up when another wallet is picked, by the page or by its user", () =>
    Effect.gen(function* () {
      const picked = yield* phone();
      yield* Effect.gen(function* () {
        const click = yield* Effect.forkChild(Connection.connect(picked.wallet));
        yield* turn;
        assert.deepStrictEqual(
          yield* Connection.connect(host(known())),
          connectedTo("host.wallet"),
        );
        yield* turn;
        assert.isTrue(interrupted(click));
        assert.deepStrictEqual(picked.events, ["shown", "cancel"]);
      }).pipe(app());
      const around = yield* phone();
      yield* Effect.gen(function* () {
        yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        assert.deepStrictEqual(around.events, ["shown"]);
        yield* Connection.connect(listed("io.metamask", known()));
        yield* turn;
        assert.deepStrictEqual(around.events, ["shown", "cancel"]);
      }).pipe(app(undefined, Wallets.of([{ ...around.wallet, host: true }])));
    }),
  );

  it.effect("is over before the same wallet is asked again", () =>
    Effect.gen(function* () {
      const gone = yield* Deferred.make<void>();
      const { approve, events, wallet } = yield* phone(Deferred.await(gone));
      yield* Effect.gen(function* () {
        const states = yield* watched;
        const first = yield* Effect.forkChild(Connection.connect(wallet));
        yield* turn;
        const second = yield* Effect.forkChild(Connection.connect(wallet));
        yield* turn;
        assert.isTrue(interrupted(first));
        assert.deepStrictEqual(events, ["shown", "cancel"]);
        // given up while it waits: the wallet showed nothing for this one
        const third = yield* Effect.forkChild(Connection.connect(wallet));
        yield* turn;
        assert.isTrue(interrupted(second));
        assert.deepStrictEqual(events, ["shown", "cancel"]);
        yield* Deferred.succeed(gone, undefined);
        yield* turn;
        assert.deepStrictEqual(events, ["shown", "cancel", "shown"]);
        yield* approve;
        assert.deepStrictEqual(yield* Fiber.join(third), connectedTo("phone"));
        yield* turn;
        assert.deepStrictEqual(
          states.map((state) => state.status),
          ["disconnected", "connecting", "connected"],
        );
        assert.strictEqual(events.length, 3);
      }).pipe(app());
    }),
  );

  it.effect("goes before `disconnect` when the user disconnects meanwhile", () =>
    Effect.gen(function* () {
      const gone = yield* Deferred.make<void>();
      const { events, wallet } = yield* phone(Deferred.await(gone));
      yield* Effect.gen(function* () {
        yield* Effect.forkChild(Connection.connect(wallet));
        yield* turn;
        const leaving = yield* Effect.forkChild(Connection.disconnect);
        yield* turn;
        assert.deepStrictEqual(events, ["shown", "cancel"]);
        yield* Deferred.succeed(gone, undefined);
        yield* Fiber.join(leaving);
        assert.deepStrictEqual(events, ["shown", "cancel", "disconnect"]);
      }).pipe(app());
    }),
  );

  it.effect("is not given up once the wallet answered: yes, no, or its chain still to say", () =>
    Effect.gen(function* () {
      const { approve, events, wallet } = yield* phone();
      yield* Effect.gen(function* () {
        const click = yield* Effect.forkChild(Connection.connect(wallet));
        yield* turn;
        // the answer comes first, and whoever waits goes in the same moment
        yield* approve;
        yield* turn;
        yield* Fiber.interrupt(click);
        yield* Connection.connect(host(known()));
        yield* turn;
        // connected, and then disconnected for the other: it was never asked to give up
        assert.deepStrictEqual(events, ["shown", "disconnect"]);
      }).pipe(app());

      let cancelled = 0;
      const cancel = Effect.sync(() => void cancelled++);
      yield* Effect.gen(function* () {
        yield* Effect.exit(Connection.connect({ ...listed("no", fresh(refusal)), cancel }));
        const silent = scripted({
          eth_requestAccounts: gives([alice]),
          eth_chainId: () => Effect.never,
        });
        const click = yield* Effect.forkChild(
          Connection.connect({ ...listed("slow", silent), cancel }),
        );
        yield* turn;
        assert.deepStrictEqual(asked(silent), ["eth_requestAccounts", "eth_chainId"]);
        yield* Fiber.interrupt(click);
        yield* turn;
        assert.strictEqual(cancelled, 0);
      }).pipe(app());
    }),
  );

  it.effect("is given up when another wallet is picked before its answer was read", () =>
    Effect.gen(function* () {
      const { approve, events, wallet } = yield* phone();
      yield* Effect.gen(function* () {
        const states = yield* watched;
        const click = yield* Effect.forkChild(Connection.connect(wallet));
        yield* turn;
        yield* approve;
        // no turn in between: the answer is on its way, and nobody has it yet
        yield* Connection.connect(host(known()));
        yield* turn;
        assert.isTrue(interrupted(click));
        assert.deepStrictEqual(events, ["shown", "cancel"]);
        assert.deepStrictEqual(yield* Connection.get, connectedTo("host.wallet"));
        assert.isFalse(states.some((state) => "accounts" in state && state.wallet === "phone"));
      }).pipe(app());
    }),
  );

  it.effect("is a warning when the wallet dies of it, and the app goes on", () =>
    Effect.gen(function* () {
      const logged: Array<unknown> = [];
      const logger = Logger.make(({ logLevel, message }) => {
        if (logLevel === "Warn") logged.push(message);
      });
      const { approve, wallet } = yield* phone(Effect.die("a broken wallet"));
      yield* Effect.gen(function* () {
        const click = yield* Effect.forkChild(Connection.connect(wallet));
        yield* turn;
        yield* Fiber.interrupt(click);
        yield* turn;
        assert.include(JSON.stringify(logged), "The wallet phone did not give up its prompt");
        yield* approve;
        assert.deepStrictEqual(yield* Connection.connect(wallet), connectedTo("phone"));
      }).pipe(app(), Effect.provide(Logger.layer([logger])));
    }),
  );
});

describe("Connection.disconnect: what a wallet keeps open", () => {
  /** A wallet with a session, and how many times the session was ended. */
  const phone = (ending: Effect.Effect<void> = Effect.void) => {
    const session = { ended: 0 };
    const wallet: Wallets.Wallet = {
      ...listed("phone", known()),
      disconnect: Effect.andThen(
        Effect.sync(() => void session.ended++),
        ending,
      ),
    };
    return { session, wallet };
  };

  it.effect("is ended by the wallet, once the state has changed", () =>
    Effect.gen(function* () {
      const states: Array<Connection.State> = [];
      const connection = yield* Deferred.make<Effect.Effect<Connection.State>>();
      const { session, wallet } = phone(
        Effect.flatMap(Effect.flatten(Deferred.await(connection)), (state) =>
          Effect.sync(() => void states.push(state)),
        ),
      );
      yield* Effect.gen(function* () {
        yield* Deferred.succeed(connection, (yield* Connection.Connection).get);
        yield* Connection.connect(wallet);
        assert.strictEqual(session.ended, 0);
        yield* Connection.disconnect;
        assert.strictEqual(session.ended, 1);
        assert.deepStrictEqual(states, [{ status: "disconnected", left: "phone" }]);
        // there is nothing left to end
        yield* Connection.disconnect;
        assert.strictEqual(session.ended, 1);
      }).pipe(app(undefined, Wallets.of([wallet])));
    }),
  );

  it.effect("is ended for a stored connection that was not confirmed", () => {
    const { session, wallet } = phone();
    return Effect.gen(function* () {
      yield* Connection.disconnect;
      assert.strictEqual(session.ended, 1);
    }).pipe(app({ initial: stored("phone") }, Wallets.of([wallet])));
  });

  it.effect("stays open when the page goes away", () => {
    const { session, wallet } = phone();
    return Effect.gen(function* () {
      yield* Connection.connect(wallet).pipe(app());
      assert.strictEqual(session.ended, 0);
    });
  });

  it.effect("is ended when another wallet is connected in its place, and not before", () =>
    Effect.gen(function* () {
      const { session, wallet } = phone();
      yield* Connection.connect(wallet);
      // asked and refused, or given up: the phone is still the connected one
      yield* Effect.exit(Connection.connect(listed("no.wallet", fresh(refusal))));
      const asking = yield* Effect.forkChild(
        Connection.connect(listed("slow.wallet", fresh(Effect.never))),
      );
      yield* turn;
      yield* Fiber.interrupt(asking);
      assert.strictEqual((yield* Connection.get).status, "connected");
      // the same wallet once more is no other one
      yield* Connection.connect(wallet);
      yield* turn;
      assert.strictEqual(session.ended, 0);
      // an extension: it is asked nothing when its turn comes to go
      const metamask = known();
      yield* Connection.connect(listed("io.metamask", metamask));
      yield* turn;
      assert.strictEqual(session.ended, 1);
      const asks = asked(metamask);
      yield* Connection.connect(wallet);
      yield* turn;
      assert.deepStrictEqual(asked(metamask), asks);
      assert.strictEqual(metamask.listenerCount("accountsChanged"), 0);
    }).pipe(app()),
  );

  it.effect("stays open when another entry of the list has the same provider", () =>
    Effect.gen(function* () {
      const provider = scripted({ eth_requestAccounts: gives([alice]), eth_chainId: gives("0x1") });
      let ended = 0;
      const disconnect = Effect.sync(() => {
        ended++;
        provider.emit("accountsChanged", []);
      });
      yield* Connection.connect({ ...listed("one", provider), disconnect });
      yield* Connection.connect({ ...listed("two", provider), disconnect });
      yield* turn;
      assert.deepInclude(yield* Connection.get, { status: "connected", wallet: "two" });
      assert.strictEqual(ended, 0);
      yield* Connection.disconnect;
      assert.strictEqual(ended, 1);
    }).pipe(app()),
  );

  it.effect("holds nobody when it never ends: the new wallet is connected", () =>
    Effect.gen(function* () {
      const { wallet } = phone(Effect.never);
      yield* Connection.connect(wallet);
      const state = yield* Connection.connect(listed("io.metamask", known()));
      assert.deepStrictEqual(state, connectedTo("io.metamask"));
    }).pipe(app()),
  );

  it.effect("is ended for a stored connection that another wallet takes the place of", () => {
    const { session, wallet } = phone();
    return Effect.gen(function* () {
      yield* Connection.connect(listed("io.metamask", known()));
      yield* turn;
      assert.strictEqual(session.ended, 1);
    }).pipe(app({ initial: stored("phone") }, Wallets.of([wallet])));
  });

  it.effect("leaves the app disconnected when the wallet dies ending it", () => {
    const { wallet } = phone(Effect.die("a broken wallet"));
    return Effect.gen(function* () {
      yield* Connection.connect(wallet);
      yield* Connection.disconnect;
      assert.deepStrictEqual(yield* Connection.get, { status: "disconnected", left: "phone" });
    }).pipe(app());
  });

  it.effect("holds nobody but who waits for it when it never ends", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<void>();
      const done = yield* Deferred.make<void>();
      const { wallet } = phone(
        Effect.andThen(Deferred.await(answer), Deferred.succeed(done, undefined)),
      );
      yield* Effect.gen(function* () {
        yield* Connection.connect(wallet);
        const leaving = yield* Effect.forkChild(Connection.disconnect);
        yield* turn;
        assert.isUndefined(leaving.pollUnsafe());
        assert.strictEqual((yield* Connection.get).status, "disconnected");
        // the app goes on
        yield* Connection.connect(host(known()));
        assert.deepStrictEqual(yield* Connection.get, connectedTo("host.wallet"));
        // whoever waited may give up: the wallet still gets to end it
        yield* Fiber.interrupt(leaving);
        yield* Deferred.succeed(answer, undefined);
        yield* Deferred.await(done);
      }).pipe(app());
    }),
  );

  it.effect("is ended for a wallet that is being asked, once it is asked no more", () =>
    Effect.gen(function* () {
      const events: Array<string> = [];
      const phone: Wallets.Wallet = {
        id: "phone",
        name: "Phone",
        // its user has the code of a session on screen
        provider: Effect.onInterrupt(Effect.never, () => note("let go")),
        disconnect: note("ended"),
      };
      function note(event: string) {
        return Effect.sync(() => void events.push(event));
      }
      yield* Effect.gen(function* () {
        yield* Effect.forkChild(Connection.connect(phone));
        yield* turn;
        yield* Connection.disconnect;
        assert.deepStrictEqual(events, ["let go", "ended"]);
      }).pipe(app());
      // the page asked it, and not a click
      yield* Effect.gen(function* () {
        yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        yield* Connection.disconnect;
        assert.deepStrictEqual(events.slice(2), ["let go", "ended"]);
      }).pipe(app(undefined, Wallets.of([{ ...phone, host: true }])));
    }),
  );

  it.effect("is ended for each wallet at once: the connected one is the one left", () => {
    const first = phone();
    const second = phone();
    return Effect.gen(function* () {
      yield* Connection.connect(first.wallet);
      yield* Effect.forkChild(
        Connection.connect({
          ...second.wallet,
          id: "other",
          provider: Effect.succeed(fresh(Effect.never)),
        }),
      );
      yield* turn;
      yield* Connection.disconnect;
      assert.deepStrictEqual(yield* Connection.get, { status: "disconnected", left: "phone" });
      assert.deepStrictEqual([first.session.ended, second.session.ended], [1, 1]);
    }).pipe(app());
  });

  it.effect("is waited for by a click on the same wallet, and by no other", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<void>();
      const { session, wallet } = phone(Deferred.await(answer));
      const provider = known();
      const again = { ...wallet, provider: Effect.succeed(provider) };
      yield* Effect.gen(function* () {
        yield* Connection.connect(wallet);
        yield* Effect.forkChild(Connection.disconnect);
        yield* turn;
        const click = yield* Effect.forkChild(Connection.connect(again));
        yield* turn;
        // the app shows it at once, and the wallet is asked nothing yet
        assert.strictEqual((yield* Connection.get).status, "connecting");
        assert.deepStrictEqual(asked(provider), []);
        // left again meanwhile: it is the same ending
        yield* Effect.forkChild(Connection.disconnect);
        yield* turn;
        assert.isTrue(interrupted(click));
        assert.strictEqual(session.ended, 1);
        const last = yield* Effect.forkChild(Connection.connect(again));
        yield* turn;
        yield* Deferred.succeed(answer, undefined);
        assert.deepStrictEqual(yield* Fiber.join(last), connectedTo("phone"));
        yield* Connection.disconnect;
        assert.strictEqual(session.ended, 2);
      }).pipe(app());
    }),
  );

  it.effect("asks for the list only to find a remembered wallet, and lets its caller give up", () =>
    Effect.gen(function* () {
      const silent = Layer.succeed(Wallets.Wallets)({ get: Effect.never, changes: Stream.never });
      yield* Effect.gen(function* () {
        yield* Connection.connect(phone().wallet);
        yield* Connection.disconnect;
        yield* Connection.disconnect;
      }).pipe(app(undefined, silent));
      yield* Effect.gen(function* () {
        const leaving = yield* Effect.forkChild(Connection.disconnect);
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, {
          status: "disconnected",
          left: "io.metamask",
        });
        yield* Fiber.interrupt(leaving);
      }).pipe(app({ initial: stored("io.metamask") }, silent));
    }),
  );
});
