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
  cut(bytes.map(request), { maxCalls, maxBytes, maxGas: unweighed }).map((piece) => piece.length);

const unbound = Number.POSITIVE_INFINITY;
/** More gas than any test weighs. */
const unweighed = 1n << 255n;

/** The sizes of the pieces of calls that say these weights, `undefined` for none, in calls. */
const weighed = (weights: ReadonlyArray<bigint | undefined>, maxGas: bigint) =>
  cut(
    weights.map((weight) => ({ ...request(36), ...(weight !== undefined && { weight }) })),
    { maxCalls: unbound, maxBytes: unbound, maxGas },
  ).map((piece) => piece.length);

describe("a group cut in pieces", () => {
  it("is one piece when it fits, and none when there is nothing", () => {
    assert.deepStrictEqual(sizes([36, 36, 36], 3, unbound), [3]);
    assert.deepStrictEqual(sizes([], 3, unbound), []);
  });

  it("has at most maxCalls calls in a piece, in order", () => {
    assert.deepStrictEqual(sizes(Array(7).fill(36), 3, unbound), [3, 3, 1]);
    const requests = [1, 2, 3, 4, 5].map(request);
    assert.deepStrictEqual(
      cut(requests, { maxCalls: 2, maxBytes: unbound, maxGas: unweighed }).flat(),
      requests,
    );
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

  it("holds no more gas in a piece than maxGas, as the functions weigh their calls", () => {
    // 100 quotes at 500,000 gas fill 50,000,000 exactly: one piece, the 101st starts another
    assert.deepStrictEqual(weighed(Array(101).fill(500_000n), 50_000_000n), [100, 1]);
    assert.deepStrictEqual(weighed(Array(100).fill(500_000n), 30_000_000n), [60, 40]);
    // the weight that passes the cap starts the next piece, in order
    assert.deepStrictEqual(weighed([4n, 4n, 4n, 1n], 10n), [2, 2]);
  });

  it("counts 0 for a call whose function says no gas", () => {
    assert.deepStrictEqual(weighed([undefined, 10n, undefined, undefined], 10n), [4]);
    assert.deepStrictEqual(weighed([10n, undefined, 1n], 10n), [2, 1]);
  });

  it("leaves a call heavier than maxGas alone in its piece", () => {
    assert.deepStrictEqual(weighed([1n, 11n, 1n, 1n], 10n), [1, 1, 2]);
    assert.deepStrictEqual(weighed([11n, 11n], 10n), [1, 1]);
  });
});
