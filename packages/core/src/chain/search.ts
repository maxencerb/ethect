/**
 * The block of a time, between one that is not past it and one that is: found from the pace of the
 * chain, in one look when it is steady, and by halves when it is not.
 */
import { Effect } from "effect";
import { noBlock } from "../internal/noBlock.ts";
import type { Error, Transport } from "../transport/service.ts";
import { ask } from "../internal/ask.ts";
import { getBlockByNumber } from "../rpc/namespaces/eth/blocks.ts";
import { fromBlock, type Head } from "./heads.ts";

/** A block, and its time in Unix seconds: none when the node does not have the block. */
export interface Point {
  readonly number: bigint;
  readonly timestamp: bigint | undefined;
}

/**
 * The block at a height. None when the node does not have it: it answers `null`, or says that it
 * dropped it (EIP-4444). Another block than the one asked for is no answer.
 */
export const look = (number: bigint): Effect.Effect<Head | undefined, Error, Transport> =>
  ask(getBlockByNumber(number, false)).pipe(
    Effect.map(fromBlock),
    Effect.catchTag("RpcError", (error) =>
      error.reason._tag === "PrunedHistoryUnavailable"
        ? Effect.succeed(undefined)
        : Effect.fail(error),
    ),
    Effect.flatMap((head) =>
      head !== undefined && head.number !== number
        ? Effect.fail(noBlock(number))
        : Effect.succeed(head),
    ),
  );

/**
 * The last block made at `time` or before it, and the one after it, which is past the time. It is
 * given an earlier block, `from`, and one that is past the time, `to`.
 *
 * A block that the node does not have counts as one before the time: old blocks are the ones that a
 * node drops. So a last block without a time is one that the node does not have, and the block that
 * was looked for is that one or an earlier one.
 */
export const lastUntil: <From extends Point>(
  time: bigint,
  from: From,
  to: Head,
) => Effect.Effect<readonly [last: From | Head | Point, next: Head], Error, Transport> =
  Effect.fnUntraced(function* (time: bigint, from: Point, to: Head) {
    let last = from;
    let next = to;
    for (let steady = true; next.number - last.number > 1n; steady = !steady) {
      const span = next.number - last.number;
      // `last` is not past the time and `next` is: the guess is below `next`
      const ahead =
        steady && last.timestamp !== undefined
          ? ((time - last.timestamp) * span) / (next.timestamp - last.timestamp)
          : span / 2n;
      const number = last.number + ahead;
      const [guess, after] = yield* Effect.all([look(number), look(number + 1n)], {
        concurrency: "unbounded",
      });
      if (guess !== undefined && guess.timestamp > time) {
        next = guess;
      } else if (after !== undefined && after.timestamp > time) {
        last = guess ?? { number, timestamp: undefined };
        next = after;
      } else {
        last = after ?? { number: number + 1n, timestamp: undefined };
      }
    }
    return [last, next] as const;
  });
