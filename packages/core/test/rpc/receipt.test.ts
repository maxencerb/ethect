import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Hex } from "../../src/index.ts";
import { Receipt } from "../../src/rpc.ts";
import { decodeResult } from "../../src/internal/codec.ts";

const wire = {
  type: "0x2",
  status: "0x1",
  transactionHash: `0x${"11".repeat(32)}`,
  transactionIndex: "0x0",
  blockHash: `0x${"44".repeat(32)}`,
  blockNumber: "0x10",
  blockTimestamp: "0x65",
  from: `0x${"22".repeat(20)}`,
  to: `0x${"33".repeat(20)}`,
  cumulativeGasUsed: "0x5208",
  gasUsed: "0x5208",
  effectiveGasPrice: "0x1",
  logs: [],
  logsBloom: "0x00",
};

describe("Receipt.schema", () => {
  it.effect("keeps the time of the block where the node gives it", () =>
    Effect.gen(function* () {
      const read = yield* Schema.decodeUnknownEffect(Receipt.schema)(wire);
      assert.propertyVal(read, "blockTimestamp", 101n);
      assert.deepStrictEqual(yield* Schema.encodeEffect(Receipt.schema)(read), wire);

      // as a method reads it, by shape and in full
      const answer = decodeResult("eth_getTransactionReceipt", Receipt.schema);
      assert.deepStrictEqual(yield* answer(wire), read);
      assert.deepStrictEqual(yield* answer(wire).pipe(Hex.withCheck("strict")), read);
    }),
  );

  it.effect("has no time where the node gives none", () =>
    Effect.gen(function* () {
      const { blockTimestamp: _, ...untimed } = wire;
      const answer = decodeResult("eth_getTransactionReceipt", Receipt.schema);
      for (const given of [untimed, { ...wire, blockTimestamp: null }]) {
        assert.notProperty(yield* answer(given), "blockTimestamp");
      }
    }),
  );
});
