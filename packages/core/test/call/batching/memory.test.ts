import { assert, describe, it } from "@effect/vitest";
import * as Memory from "../../../src/call/batching/memory.ts";
import type * as BlockId from "../../../src/rpc/shapes/BlockId.ts";

const hash = { blockHash: `0x${"ab".repeat(32)}` } as const;

/** Which of these blocks Multicall3 is asked at where it is deployed. */
const asked = (memory: Memory.Memory, blocks: ReadonlyArray<BlockId.BlockId>) =>
  blocks.map((block) => Memory.deployedAt(memory, block));

describe("what is remembered of a node", () => {
  it("asks Multicall3 where it is deployed until it did not answer", () => {
    const memory = Memory.make(true);
    assert.deepStrictEqual(asked(memory, [0n, 5n, "latest", "earliest", hash]), [
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it("does not ask at a block up to the highest it did not answer at", () => {
    const memory = Memory.make(true);
    Memory.missed(memory, 100n);
    assert.deepStrictEqual(asked(memory, [99n, 100n, 101n, { blockNumber: 100n }, "earliest"]), [
      false,
      false,
      true,
      false,
      false,
    ]);
    // a lower miss says nothing new
    Memory.missed(memory, 50n);
    assert.strictEqual(memory.absentUntil, 100n);
    Memory.missed(memory, { blockNumber: 150n });
    assert.deepStrictEqual(asked(memory, [150n, 151n]), [false, true]);
    // the head and a block named by its hash may be above: they are still asked
    assert.deepStrictEqual(asked(memory, ["latest", "pending", "safe", "finalized", hash]), [
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it("asks nowhere once Multicall3 did not answer at the head", () => {
    for (const tag of ["latest", "pending", "safe", "finalized"] as const) {
      const memory = Memory.make(true);
      Memory.missed(memory, tag);
      assert.deepStrictEqual(asked(memory, [0n, 10n ** 30n, "latest", "finalized", hash]), [
        false,
        false,
        false,
        false,
        false,
      ]);
    }
  });

  it("learns nothing from a block named by its hash: its height is not known", () => {
    const memory = Memory.make(true);
    Memory.missed(memory, hash);
    assert.strictEqual(memory.absentUntil, undefined);
    assert.deepStrictEqual(asked(memory, [5n, hash]), [true, true]);
  });

  it("starts as if Multicall3 were nowhere when told it is not deployed", () => {
    const memory = Memory.make(false);
    assert.deepStrictEqual(asked(memory, [0n, 5n, "latest", hash]), [false, false, false, false]);
    assert.strictEqual(memory.overrides, undefined);
  });
});
