import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Connection, Wallets } from "../../src/index.ts";
import { TestWallet } from "../../src/testing.ts";
import { alice, gives, node, on, refuses } from "../signer/wallet/scripted.ts";
import { app, listed, turn, user, watched } from "./app.ts";

/** A wallet of a test, on mainnet. It needs no node. */
const testWallet = (options: Partial<TestWallet.Options> = {}) =>
  TestWallet.make({ accounts: [alice], chains: [1], ...options });

const REVOKE = "wallet_revokePermissions";

describe("Wallets.revoking", () => {
  it.effect("has every wallet read forget the page: the next connection asks the user again", () =>
    Effect.gen(function* () {
      for (const like of [undefined, ...Object.values(TestWallet.profiles)]) {
        const asking = user();
        const made = yield* testWallet({ approve: asking.approve, ...(like && { like }) });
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
    "waits one second for a wallet that never answers, then runs its own `disconnect`",
    () =>
      Effect.gen(function* () {
        let ended = 0;
        const { provider } = on(1, {
          eth_requestAccounts: gives([alice]),
          [REVOKE]: () => Effect.never,
        });
        yield* Connection.connect(
          Wallets.revoking({
            ...listed("mute.wallet", provider),
            disconnect: Effect.sync(() => void ended++),
          }),
        );
        const leaving = yield* Effect.forkChild(Connection.disconnect);
        yield* turn;
        // the app has the state at once
        assert.strictEqual((yield* Connection.get).status, "disconnected");
        yield* TestClock.adjust("999 millis");
        assert.isUndefined(leaving.pollUnsafe());
        assert.strictEqual(ended, 0);
        yield* TestClock.adjust("1 millis");
        yield* Fiber.join(leaving);
        assert.strictEqual(ended, 1);
      }).pipe(app()),
  );

  it.effect("asks no provider for it: a wallet that opens a session for one opens none", () => {
    let opened = 0;
    let ended = 0;
    const phone = Wallets.revoking({
      id: "phone",
      name: "Phone",
      provider: Effect.suspend(() => {
        opened++;
        return Effect.never;
      }),
      disconnect: Effect.sync(() => void ended++),
    });
    const stored = {
      status: "reconnecting",
      wallet: "phone",
      accounts: [alice],
      chainId: 1,
    } as const;
    return Effect.gen(function* () {
      yield* Connection.disconnect;
      assert.deepStrictEqual([opened, ended], [0, 1]);
    }).pipe(app({ initial: stored }, Wallets.of([phone])));
  });

  it.effect(
    "changes nothing else: another wallet picked, or the page that goes, revokes nothing",
    () =>
      Effect.gen(function* () {
        const one = yield* testWallet();
        const other = yield* testWallet();
        const wallet = Wallets.revoking({ ...one.wallet, icon: "data:,", host: true });
        const { provider: _, disconnect: __, ...rest } = wallet;
        assert.deepStrictEqual(rest, {
          id: "test.wallet",
          name: "Test wallet",
          icon: "data:,",
          host: true,
        });
        yield* Effect.gen(function* () {
          yield* Connection.connect(wallet);
          yield* Connection.connect({ ...other.wallet, id: "other.wallet" });
        }).pipe(app());
        assert.notInclude(
          (yield* one.requests).map(({ method }) => method),
          REVOKE,
        );
      }).pipe(node()),
  );
});
