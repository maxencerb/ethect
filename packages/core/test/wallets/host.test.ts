import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Layer, Scope } from "effect";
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

const disconnected: Connection.State = { status: "disconnected" };
const connecting: Connection.State = { status: "connecting", wallet: "host.wallet" };
const left: Connection.State = { status: "disconnected", left: "host.wallet" };

const connectedTo = (wallet: string, account: Address.Address = alice): Connection.State => ({
  status: "connected",
  wallet,
  accounts: [account],
  chainId: 1,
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
        connecting,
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
          provider: Effect.fail(new Signer.Error({ reason: "Unknown", message: "No parent" })),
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
            connecting,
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

  it.effect("stays open when the page goes away, or another wallet is connected", () => {
    const { session, wallet } = phone();
    return Effect.gen(function* () {
      yield* Effect.gen(function* () {
        yield* Connection.connect(wallet);
        yield* Connection.connect(host(known()));
      }).pipe(app());
      yield* Connection.connect(wallet).pipe(app());
      assert.strictEqual(session.ended, 0);
    });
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
});
