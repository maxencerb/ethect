import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { RpcError, type Transport, TransportError } from "../../src/index.ts";
import * as Range from "../../src/events/range.ts";

/** A node that reads `limit` blocks at once, and says so with these words when asked for more. */
const limited = (limit: bigint, message: string, code = -32000) => {
  const asked: Array<readonly [from: bigint, to: bigint]> = [];
  return {
    asked,
    /** Gives the blocks it read, as a range. */
    read: (from: bigint, to: bigint): Effect.Effect<string, Transport.Error> =>
      Effect.suspend(() => {
        asked.push([from, to]);
        return to - from + 1n > limit
          ? Effect.fail(RpcError.fromWire({ code, message }))
          : Effect.succeed(`${from}-${to}`);
      }),
  };
};

/** Reads `from..to` a piece at a time, as `Ev.logs` and `Ev.pages` do. */
const all = <R>(
  read: (from: bigint, to: bigint) => Effect.Effect<string, Transport.Error, R>,
  from: bigint,
  to: bigint,
) =>
  Effect.gen(function* () {
    const pieces: Array<string> = [];
    let pace = Range.unknown;
    for (let cursor = from; cursor <= to;) {
      const piece = yield* Range.piece(read, cursor, to, pace);
      pieces.push(piece.value);
      cursor = piece.toBlock + 1n;
      pace = piece.pace;
    }
    return pieces;
  });

const widths = (asked: ReadonlyArray<readonly [bigint, bigint]>) =>
  asked.map(([from, to]) => Number(to - from + 1n));

describe("a range read in pieces", () => {
  it.effect("is asked for at once when the node reads it", () =>
    Effect.gen(function* () {
      const node = limited(100n, "limit exceeded");
      assert.deepStrictEqual(yield* all(node.read, 0n, 49n), ["0-49"]);
      assert.deepStrictEqual(node.asked, [[0n, 49n]]);
    }),
  );

  it.effect("is halved when the node refuses it, down to what the node reads", () =>
    Effect.gen(function* () {
      const node = limited(5n, "limit exceeded", -32005);
      const pieces = yield* all(node.read, 0n, 19n);
      // every block once, in order
      assert.deepStrictEqual(pieces, ["0-4", "5-9", "10-14", "15-19"]);
      // 20 and 10 are refused, 5 is read
      assert.deepStrictEqual(widths(node.asked).slice(0, 3), [20, 10, 5]);
    }),
  );

  it.effect("grows back after a piece: twice as wide, and halved again when that is refused", () =>
    Effect.gen(function* () {
      // words no client has: nothing says the refusal is for the number of blocks
      const node = limited(5n, "limit exceeded");
      yield* all(node.read, 0n, 19n);
      assert.deepStrictEqual(widths(node.asked), [20, 10, 5, 10, 5, 10, 5, 5]);
    }),
  );

  it.effect("never asks again for as many blocks as a node refused for their number", () =>
    Effect.gen(function* () {
      // Besu's words: a limit on blocks, which it does not say in its message
      const node = limited(5n, "Requested range exceeds maximum RPC range limit");
      yield* all(node.read, 0n, 19n);
      assert.deepStrictEqual(widths(node.asked), [20, 10, 5, 5, 5, 5]);
    }),
  );

  it.effect("asks for as many blocks as the node says it reads, from the first refusal on", () =>
    Effect.gen(function* () {
      const node = limited(5n, "query exceeds max block range 5");
      const pieces = yield* all(node.read, 0n, 21n);
      assert.deepStrictEqual(pieces, ["0-4", "5-9", "10-14", "15-19", "20-21"]);
      assert.deepStrictEqual(widths(node.asked), [22, 5, 5, 5, 5, 2]);
    }),
  );

  it.effect("halves when the limit a node says is not one it keeps", () =>
    Effect.gen(function* () {
      const node = limited(3n, "query exceeds max block range 8");
      yield* all(node.read, 0n, 15n);
      // 8 is refused as 16 was: from then on the node is asked for half of what it refused
      assert.deepStrictEqual(widths(node.asked), [16, 8, 4, 2, 2, 2, 2, 2, 2, 2, 2]);
    }),
  );

  it.effect("fails with the node's error when one block is refused", () =>
    Effect.gen(function* () {
      const node = limited(0n, "pruned history unavailable", 4444);
      const error = yield* Effect.flip(all(node.read, 0n, 7n));
      assert.strictEqual(
        error._tag === "RpcError" && error.reason._tag,
        "PrunedHistoryUnavailable",
      );
      assert.deepStrictEqual(widths(node.asked), [8, 4, 2, 1]);
    }),
  );

  it.effect("does not halve when the node could not be asked", () =>
    Effect.gen(function* () {
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node is down",
      });
      let asked = 0;
      const read = () =>
        Effect.suspend(() => {
          asked++;
          return Effect.fail(down);
        });
      assert.strictEqual(yield* Effect.flip(all(read, 0n, 99n)), down);
      assert.strictEqual(asked, 1);
    }),
  );

  it.effect("narrows one piece for too many logs, and no other", () =>
    Effect.gen(function* () {
      // blocks 8 to 11 hold too many logs to be read with any other
      const asked: Array<number> = [];
      const read = (from: bigint, to: bigint) =>
        Effect.suspend(() => {
          asked.push(Number(to - from + 1n));
          const busy = from <= 11n && to >= 8n;
          return busy && to > from
            ? Effect.fail(
                RpcError.fromWire({
                  code: -32005,
                  message: "query returned more than 10000 results",
                }),
              )
            : Effect.succeed(`${from}-${to}`);
        });
      const pieces = yield* all(read, 0n, 31n);
      assert.deepStrictEqual(pieces, [
        "0-7",
        "8-8",
        "9-9",
        "10-10",
        "11-11",
        "12-13",
        "14-17",
        "18-25",
        "26-31",
      ]);
      assert.deepStrictEqual(asked, [32, 16, 8, 16, 8, 4, 2, 1, 2, 1, 2, 1, 2, 1, 2, 4, 8, 6]);
    }),
  );
});
