import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Revert, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestSigner } from "../../src/testing.ts";
import { Batching, deployed } from "../delegation/kit.ts";
import { anvil } from "../harness/anvil.ts";
import { halting } from "../harness/transports.ts";
import { Alice } from "../signer/local/kit.ts";
import { alice, bob, made } from "./simulate/kit.ts";

/** A contract whose every call is an invalid opcode, as the `assert` of Solidity before 0.8. */
const burner = made(3);

const pays = { to: bob, value: 1n } as const;
const burns = { to: burner } as const;

/** The failure of calls that were not sent, for the one that burnt the gas. */
const refused = Effect.fnUntraced(function* (calls: Parameters<typeof Tx.send>[0]) {
  yield* Anvil.setCode(burner, "0xfe");
  const nonce = yield* Eth.getTransactionCount(alice, "pending");
  const error = yield* Effect.flip(Tx.send(calls));
  assert.instanceOf(error, Tx.Reverted);
  assert.instanceOf(error.reason, Revert.Unknown);
  assert.deepStrictEqual(error.receipts, []);
  assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), nonce);
  return error;
});

anvil("a call that burns all the gas is named before anything is sent", (it) => {
  for (const [signer, layer] of [
    ["a key", Alice],
    ["the test signer", TestSigner.layer()],
  ] as const) {
    it.effect(`${signer}: alone`, () =>
      Effect.gen(function* () {
        const { call, message } = yield* refused(burns);
        assert.strictEqual(call, 0);
        assert.match(message, /reverted without data \(the node said: .*opcode/i);
      }).pipe(Effect.provide(layer)),
    );
  }

  it.effect("a key: among several, one transaction each", () =>
    Effect.gen(function* () {
      for (const [calls, place] of [
        [[burns, pays], 0],
        [[pays, burns], 1],
        [[pays, pays, burns, pays, pays], 2],
      ] as const) {
        const { call, message } = yield* refused(calls);
        assert.strictEqual(call, place);
        assert.match(message, /reverted without data \(the node said: .*opcode/i);
      }
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("the test signer: among several, one by one and as one", () =>
    Effect.gen(function* () {
      yield* Anvil.setCode(burner, "0xfe");
      const list = Tx.send([pays, burns]).pipe(Effect.provide(TestSigner.layer()));
      const second = yield* Effect.flip(list);
      assert.instanceOf(second, Tx.Reverted);
      assert.strictEqual(second.call, 1);
      assert.strictEqual(second.receipts.length, 1);
      assert.match(second.message, /reverted without data \(the node said: .*opcode/i);
      const { call } = yield* refused([pays, burns]).pipe(
        Effect.provide(TestSigner.layer({ atomic: "supported" })),
      );
      assert.strictEqual(call, 1);
    }),
  );

  it.effect("what the node says of a whole batch is told", () =>
    Effect.gen(function* () {
      yield* deployed;
      for (const layer of [Batching, TestSigner.layer({ atomic: "supported" })]) {
        const sent = Tx.send([pays, pays]).pipe(Effect.provide(layer), halting);
        const error = yield* Effect.flip(sent);
        assert.instanceOf(error, Tx.Reverted);
        assert.strictEqual(error.cause?.message, "EVM error StackUnderflow");
      }
    }),
  );

  it.effect("a key: among several in one transaction", () =>
    Effect.gen(function* () {
      yield* deployed;
      const { call } = yield* refused([pays, burns, pays]);
      assert.strictEqual(call, 1);
    }).pipe(Effect.provide(Batching)),
  );
});
