import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { keccak256 } from "viem";
import { type Call, type Hash, Signer, Tx } from "../../src/index.ts";
import { programs } from "../harness/page.ts";
import * as MockPool from "../harness/mockPool.ts";
import { Alice, alice, bob, pay } from "../signer/local/kit.ts";
import { gives, on as wallet } from "../signer/wallet/scripted.ts";
import { sendAll, settled } from "./failures.ts";

// `sendAll`, the program of the page `reference/tx/failures`, on a node that goes away after the
// third call of four. What it says is left is what was not paid.

const calls = [1000n, 1001n, 1002n, 1003n].map((value) => pay(bob.address, value));

type Node = ReturnType<typeof MockPool.make>;
/** A wallet that offers to batch. One receipt could then cover several payments. */
const inWallet = (node: Node, then: (asked: number) => void) => {
  const hashes: Array<Hash.Hash> = [];
  const { provider } = wallet(31337, {
    eth_accounts: gives([alice.address]),
    wallet_getCapabilities: gives({ "0x7a69": { atomic: { status: "supported" } } }),
    wallet_sendCalls: () => Effect.fail({ code: 4001, message: "Expected separate payments" }),
    eth_sendTransaction: () =>
      Effect.sync(() => {
        const hash = `0x${String(hashes.length + 1).padStart(64, "0")}` as const;
        node.include(hash);
        then(hashes.push(hash));
        return hash;
      }),
  });
  return { hashes, layer: Signer.wallet(provider) };
};

/** How many receipts it ends with, and what is left. */
const ends = <E>(
  sending: Fiber.Fiber<
    {
      readonly receipts: ReadonlyArray<unknown>;
      readonly left: ReadonlyArray<Call.Call<unknown, unknown>>;
    },
    E
  >,
) =>
  Effect.gen(function* () {
    assert.isDefined(sending.pollUnsafe(), "it is not over");
    const { receipts, left } = yield* Fiber.join(sending);
    return [receipts.length, left] as const;
  });

describe("page: what is left of a list", () => {
  it.effect("a wallet, and a node that is down for 3 seconds after the third call", () => {
    const node = MockPool.make();
    const { hashes, layer } = inWallet(node, (asked) => {
      node.state.down = asked === 3;
    });
    return Effect.gen(function* () {
      const page = yield* programs<{ readonly sendAll: typeof sendAll }>("reference/tx/failures", [
        "settled.ts",
        "sendAll.ts",
      ]);
      const sending = yield* Effect.forkChild(page.sendAll(calls));
      yield* TestClock.adjust("3 seconds");
      assert.strictEqual(hashes.length, 3);
      assert.isTrue(node.state.down);
      assert.isUndefined(sending.pollUnsafe(), "it gave up");
      node.state.down = false;
      yield* TestClock.adjust("5 seconds");
      // it asked for three, and three are paid: the fourth one is left
      assert.deepStrictEqual(yield* ends(sending), [3, calls.slice(3)]);
      assert.strictEqual(hashes.length, 3);
    }).pipe(Effect.provide(layer), node.provide);
  });

  it.effect("a key, and a node that says nothing for 130 seconds after the third call", () => {
    const node = MockPool.make();
    const fields = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };
    return Effect.gen(function* () {
      node.state.stuck = true;
      node.state.fates = ["taken", "taken", "lost"];
      node.state.always = "never";
      const sending = yield* Effect.forkChild(sendAll(calls, { fields }));
      yield* Effect.yieldNow;
      yield* TestClock.adjust("100 millis");
      assert.strictEqual(node.sends.length, 3);
      node.state.down = true;
      yield* TestClock.adjust("130 seconds");
      assert.isUndefined(sending.pollUnsafe(), "it gave up");
      node.state.down = false;
      node.state.stuck = false;
      node.state.always = undefined;
      yield* node.until(sending, 4);
      assert.deepStrictEqual(yield* ends(sending), [3, calls.slice(3)]);
      assert.strictEqual(new Set(node.sends.map((raw) => keccak256(raw))).size, 3);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("a wait on a transport of another chain ends at once", () => {
    const node = MockPool.make();
    const pending: Tx.Transactions = {
      _tag: "Transactions",
      hashes: [`0x${"ab".repeat(32)}`],
      from: alice.address,
      chainId: 1,
    };
    return Effect.gen(function* () {
      const error = yield* Effect.flip(settled(pending, calls));
      assert.strictEqual(error._tag, "TransportUnknownChain");
    }).pipe(Effect.provide(Alice), node.provide);
  });
});
