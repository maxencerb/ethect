import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Connection, Signer, Wallets } from "../../src/index.ts";
import { TestWallet } from "../../src/testing.ts";
import { alice, gives, node, on, refuses } from "../signer/wallet/scripted.ts";
import { app, listed, turn, user, watched } from "./app.ts";

/** A wallet of a test, on mainnet. It needs no node. */
const testWallet = (options: Partial<TestWallet.Options> = {}) =>
  TestWallet.make({ accounts: [alice], chains: [1], ...options });

const REVOKE = "wallet_revokePermissions";

/** What a wallet was asked, method by method. */
const methods = (wallet: TestWallet.TestWallet) =>
  Effect.map(wallet.requests, (list) => list.map(({ method }) => method));

describe("Wallets.revoking", () => {
  it.effect("has every wallet read forget the page: the next connection asks the user again", () =>
    Effect.gen(function* () {
      // the account of a Safe is a contract, and there is no node to put one on here
      const { safe: _, ...others } = TestWallet.profiles;
      for (const like of [undefined, ...Object.values(others)]) {
        const asking = user();
        const made = yield* testWallet({
          approve: asking.approve,
          permitted: false,
          ...(like && { like }),
        });
        yield* Effect.gen(function* () {
          const [wallet] = yield* Wallets.get;
          yield* Connection.connect(wallet!);
          const states = yield* watched;
          yield* Connection.disconnect;
          yield* turn;
          const left: Connection.State = { status: "disconnected", left: "test.wallet" };
          assert.deepStrictEqual(states.slice(1), [left], like?._tag);
          const last = (yield* made.requests).at(-1);
          assert.deepStrictEqual(last, { method: REVOKE, params: [{ eth_accounts: {} }] });
          assert.deepStrictEqual(
            yield* Effect.promise(() => made.provider.request({ method: "eth_accounts" })),
            [],
          );
          yield* Connection.connect(wallet!);
          assert.deepStrictEqual(asking.prompts, ["eth_requestAccounts", "eth_requestAccounts"]);
        }).pipe(app(undefined, Wallets.of([made.wallet]).pipe(Wallets.map(Wallets.revoking))));
      }
    }).pipe(node()),
  );

  it.effect(
    "disconnects all the same from a wallet that refuses, or does not know the method",
    () =>
      Effect.gen(function* () {
        for (const answer of [refuses(-32601), refuses(4200), refuses(4001), gives("done")]) {
          const { provider } = on(1, { eth_requestAccounts: gives([alice]), [REVOKE]: answer });
          const wallet = Wallets.revoking(listed("old.wallet", provider));
          yield* Connection.connect(wallet);
          yield* Connection.disconnect;
          assert.strictEqual((yield* Connection.get).status, "disconnected");
        }
      }).pipe(app()),
  );

  it.effect(
    "waits one second for a wallet that never answers, and runs its own `disconnect` meanwhile",
    () =>
      Effect.gen(function* () {
        const order: Array<string> = [];
        const { provider } = on(1, {
          eth_requestAccounts: gives([alice]),
          [REVOKE]: () => {
            order.push("revoke");
            return Effect.never;
          },
        });
        yield* Connection.connect(
          Wallets.revoking({
            ...listed("mute.wallet", provider),
            disconnect: Effect.sync(() => void order.push("own")),
          }),
        );
        const leaving = yield* Effect.forkChild(Connection.disconnect);
        yield* turn;
        // the app has the state at once
        assert.strictEqual((yield* Connection.get).status, "disconnected");
        assert.deepStrictEqual(order, ["revoke", "own"]);
        yield* TestClock.adjust("999 millis");
        assert.isUndefined(leaving.pollUnsafe());
        yield* TestClock.adjust("1 millis");
        yield* Fiber.join(leaving);
      }).pipe(app()),
  );

  /** The connection an earlier visit stored: this page has asked the wallet nothing yet. */
  const stored = {
    status: "reconnecting",
    wallet: "stored.wallet",
    accounts: [alice],
    chainId: 1,
  } as const;

  it.effect(
    "has a wallet forget the page when the user leaves before it was asked anything",
    () => {
      const { provider } = on(1, { eth_requestAccounts: gives([alice]), [REVOKE]: gives(null) });
      let loaded = 0;
      const wallet = Wallets.revoking({
        ...listed("stored.wallet", provider),
        provider: Effect.sync(() => {
          loaded++;
          return provider;
        }),
      });
      return Effect.gen(function* () {
        yield* Connection.disconnect;
        assert.strictEqual(loaded, 1);
        assert.deepStrictEqual(provider.requests, [
          { method: REVOKE, params: [{ eth_accounts: {} }] },
        ]);
        // the provider of a connection is the one that is asked: it is not loaded again
        yield* Connection.connect(wallet);
        yield* Connection.disconnect;
        assert.strictEqual(loaded, 2);
      }).pipe(app({ initial: stored }, Wallets.of([wallet])));
    },
  );

  it.effect("gives a wallet that loads one second in all, whether it loads or not", () =>
    Effect.gen(function* () {
      for (const provider of [
        Effect.never,
        Effect.fail(
          new Signer.Error({ reason: { _tag: "Unknown" }, message: "The SDK did not load" }),
        ),
      ]) {
        let ended = 0;
        const wallet = Wallets.revoking({
          id: "stored.wallet",
          name: "Stored",
          provider,
          disconnect: Effect.sync(() => void ended++),
        });
        yield* Effect.gen(function* () {
          const leaving = yield* Effect.forkChild(Connection.disconnect);
          yield* TestClock.adjust("1 second");
          yield* Fiber.join(leaving);
          assert.strictEqual(ended, 1);
        }).pipe(app({ initial: stored }, Wallets.of([wallet])));
      }
    }),
  );

  it.effect(
    "changes nothing else: another wallet picked, or the page that goes, revokes nothing",
    () =>
      Effect.gen(function* () {
        const one = yield* testWallet();
        const other = yield* testWallet();
        let ended = 0;
        const own = Effect.sync(() => void ended++);
        const wallet = Wallets.revoking({
          ...one.wallet,
          icon: "data:,",
          host: true,
          disconnect: own,
        });
        const { provider: _, forget: __, ...rest } = wallet;
        assert.deepStrictEqual(rest, {
          id: "test.wallet",
          name: "Test wallet",
          icon: "data:,",
          host: true,
          disconnect: own,
        });
        yield* Effect.gen(function* () {
          yield* Connection.connect(wallet);
          yield* Connection.connect(Wallets.revoking({ ...other.wallet, id: "other.wallet" }));
          yield* turn;
          // it ends what it keeps open, and keeps the permission it gave
          assert.strictEqual(ended, 1);
          yield* Connection.disconnect;
        }).pipe(app());
        yield* Connection.connect(wallet).pipe(app());
        yield* turn;
        assert.notInclude(yield* methods(one), REVOKE);
        // the user left the other one
        assert.strictEqual((yield* methods(other)).at(-1), REVOKE);
      }).pipe(node()),
  );

  it.effect("leaves the remembered wallet its permission when a host is taken with no click", () =>
    Effect.gen(function* () {
      const remembered = yield* testWallet();
      const around = yield* testWallet();
      const wallets = Wallets.of([
        { ...remembered.wallet, id: "stored.wallet" },
        { ...around.wallet, id: "host.wallet", host: true },
      ]).pipe(Wallets.map(Wallets.revoking));
      yield* Effect.gen(function* () {
        const state = yield* Connection.reconnect;
        assert.deepInclude(state, { status: "connected", wallet: "host.wallet" });
        yield* turn;
        assert.deepStrictEqual(yield* methods(remembered), []);
      }).pipe(app({ initial: stored }, wallets));
    }).pipe(node()),
  );

  it.effect("has a wallet forget the page when the user leaves while it still ends", () =>
    Effect.gen(function* () {
      const order: Array<string> = [];
      const { provider } = on(1, { eth_requestAccounts: gives([alice]) });
      const wallet: Wallets.Wallet = {
        ...listed("slow.wallet", provider),
        disconnect: Effect.sync(() => void order.push("disconnect")).pipe(
          Effect.andThen(Effect.sleep("1 second")),
        ),
        forget: Effect.sync(() => void order.push("forget")),
      };
      yield* Connection.connect(wallet);
      yield* Connection.connect((yield* testWallet()).wallet);
      yield* turn;
      assert.deepStrictEqual(order, ["disconnect"]);
      // picked again, which waits for that end, and left meanwhile
      yield* Effect.forkChild(Connection.connect(wallet));
      yield* turn;
      const leaving = yield* Effect.forkChild(Connection.disconnect);
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(leaving);
      assert.deepStrictEqual(order, ["disconnect", "forget"]);
    }).pipe(app(), node()),
  );

  it.effect("forgets the page, and ends what is open, also when the other of the two dies", () =>
    Effect.gen(function* () {
      const { provider } = on(1, { eth_requestAccounts: gives([alice]) });
      for (const broken of ["disconnect", "forget"] as const) {
        const done: Array<string> = [];
        const ends = (what: string) =>
          Effect.andThen(
            Effect.yieldNow,
            Effect.sync(() => void done.push(what)),
          );
        yield* Connection.connect({
          ...listed("broken.wallet", provider),
          disconnect: ends("disconnect"),
          forget: ends("forget"),
          [broken]: Effect.die("a broken wallet"),
        });
        yield* Connection.disconnect;
        assert.deepStrictEqual(done, [broken === "forget" ? "disconnect" : "forget"]);
      }
    }).pipe(app()),
  );
});
