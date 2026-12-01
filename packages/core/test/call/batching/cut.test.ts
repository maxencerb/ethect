import { assert, describe, it } from "@effect/vitest";
import { cut } from "../../../src/call/batching/cut.ts";
import type { Call, Hex } from "../../../src/index.ts";

/** A request whose calldata is `bytes` long. */
const request = (bytes: number): Call.Request => ({
  to: undefined,
  data: `0x${"ab".repeat(bytes)}` as Hex.Hex,
  block: "latest",
  batch: true,
});

/** The sizes of the pieces, in calls. */
const sizes = (bytes: ReadonlyArray<number>, maxCalls: number, maxBytes: number) =>
  cut(bytes.map(request), { maxCalls, maxBytes }).map((piece) => piece.length);

const unbound = Number.POSITIVE_INFINITY;

describe("a group cut in pieces", () => {
  it("is one piece when it fits, and none when there is nothing", () => {
    assert.deepStrictEqual(sizes([36, 36, 36], 3, unbound), [3]);
    assert.deepStrictEqual(sizes([], 3, unbound), []);
  });

  it("has at most maxCalls calls in a piece, in order", () => {
    assert.deepStrictEqual(sizes(Array(7).fill(36), 3, unbound), [3, 3, 1]);
    const requests = [1, 2, 3, 4, 5].map(request);
    assert.deepStrictEqual(cut(requests, { maxCalls: 2, maxBytes: unbound }).flat(), requests);
  });

  it("counts a call as aggregate3 encodes it: five words, and its calldata in whole words", () => {
    // 36 bytes of calldata are two words: 160 + 64 = 224 bytes
    assert.deepStrictEqual(sizes(Array(8).fill(36), unbound, 4 * 224), [4, 4]);
    assert.deepStrictEqual(sizes(Array(8).fill(36), unbound, 4 * 224 - 1), [3, 3, 2]);
    // no calldata is 160 bytes, and 33 bytes are two words
    assert.deepStrictEqual(sizes([0, 0, 33], unbound, 320), [2, 1]);
  });

  it("leaves a call larger than maxBytes alone in its piece", () => {
    assert.deepStrictEqual(sizes([36, 5000, 36, 36], unbound, 1000), [1, 1, 2]);
  });

  it("makes each call a piece under a limit that lets nothing through", () => {
    assert.deepStrictEqual(sizes([36, 36, 36], 0, unbound), [1, 1, 1]);
    assert.deepStrictEqual(sizes([36, 36, 36], unbound, 0), [1, 1, 1]);
  });
});
