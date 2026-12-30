import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Address, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";

const answering = (answer: unknown) =>
  Effect.provide(Layer.succeed(Transport.Transport)({ request: () => Effect.succeed(answer) }));

const balance = Eth.getBalance(Address.zero);

describe("a quantity of a node", () => {
  it.effect("is read with its leading zeros or without, and no longer than any number is", () =>
    Effect.gen(function* () {
      const most = `0x${"f".repeat(64)}`;
      assert.strictEqual(yield* balance.pipe(answering(most)), 2n ** 256n - 1n);
      assert.strictEqual(yield* balance.pipe(answering(`0x${"0".repeat(63)}7`)), 7n);
      for (const answer of [`0x${"f".repeat(2000)}`, `0x${"0".repeat(100_000)}`]) {
        const error = yield* Effect.flip(balance.pipe(answering(answer)));
        assert.strictEqual(error._tag, "CodecError");
        assert.isBelow(error.message.length, 200);
      }
      const count = Eth.getTransactionCount(Address.zero);
      const error = yield* Effect.flip(count.pipe(answering(`0x${"0".repeat(2000)}1`)));
      assert.strictEqual(error._tag, "CodecError");
    }),
  );
});
