/** A range of blocks, read in pieces as wide as the node accepts. */
import { Effect } from "effect";
import type { RpcError } from "../errors/RpcError.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Log from "../rpc/shapes/chain/Log.ts";
import type { Error, Transport } from "../transport/service.ts";
import { numberOf } from "./blocks.ts";
import { type Criteria, logsIn } from "./criteria.ts";
import * as Refusals from "./refusals.ts";

/**
 * How wide the pieces of a range are. `width` is how many blocks the next
 * piece asks for, and `most` the most the node reads at once: neither is known
 * until the node refused a range.
 */
export interface Pace {
  readonly width: bigint | undefined;
  readonly most: bigint | undefined;
}

/** Nothing is known of the node: a range is asked for at once. */
export const unknown: Pace = { width: undefined, most: undefined };

const least = (a: bigint, b: bigint | undefined) => (b === undefined || a < b ? a : b);

/** After a piece was read: the next may be twice as wide, up to the most the node reads. */
const widened = ({ width, most }: Pace): Pace => ({
  width: width === undefined ? undefined : least(width * 2n, most),
  most,
});

/**
 * After the node refused `asked` blocks: the next piece is half as wide.
 *
 * - Refused for the number of blocks: that many are never asked for again.
 *   When the node says its limit, the pieces are that wide at once.
 * - Any other refusal is taken as too many logs in these blocks: this piece is
 *   narrower, and the next ones grow back.
 */
export const narrowed = (pace: Pace, asked: bigint, refusal: RpcError): Pace => {
  const half = asked / 2n;
  const blocks = Refusals.of(refusal);
  if (blocks === undefined) return { ...pace, width: half };
  const { limit } = blocks;
  const most = limit !== undefined && limit >= 1n && limit < asked ? limit : half;
  return { width: most, most };
};

/** A piece that was read: what it holds, its last block, and how wide the next one is. */
export interface Piece<A> {
  readonly value: A;
  readonly toBlock: bigint;
  readonly pace: Pace;
}

/**
 * Reads the first blocks of `from..to`: as many as the node accepts at once.
 *
 * A range the node answers with an error is halved and asked for again, down
 * to one block. One block that fails is the failure.
 */
export const piece = <A, R>(
  read: (from: bigint, to: bigint) => Effect.Effect<A, Error, R>,
  from: bigint,
  to: bigint,
  pace: Pace,
): Effect.Effect<Piece<A>, Error, R> => {
  const end = pace.width === undefined ? to : least(from + pace.width - 1n, to);
  return read(from, end).pipe(
    Effect.map((value) => ({ value, toBlock: end, pace: widened(pace) })),
    Effect.catchTag("RpcError", (refusal) =>
      end > from
        ? piece(read, from, to, narrowed(pace, end - from + 1n, refusal))
        : Effect.fail(refusal),
    ),
  );
};

/**
 * Every log of the criteria between two blocks, in order.
 *
 * The range is asked for at once, as it is given. When the node refuses it,
 * its two ends are read for their numbers, and it is asked for in pieces.
 */
export const between = (
  criteria: Criteria | undefined,
  fromBlock: bigint | BlockId.Tag | undefined,
  toBlock: bigint | BlockId.Tag | undefined,
): Effect.Effect<ReadonlyArray<Log.Log>, Error, Transport> =>
  logsIn(criteria, {
    ...(fromBlock !== undefined && { fromBlock }),
    ...(toBlock !== undefined && { toBlock }),
  }).pipe(
    Effect.catchTag(
      "RpcError",
      Effect.fnUntraced(function* (refusal) {
        const [from, to] = yield* Effect.all(
          [numberOf(fromBlock ?? "latest"), numberOf(toBlock ?? "latest")],
          { concurrency: "unbounded" },
        );
        if (to <= from) return yield* Effect.fail(refusal);
        const logs: Array<Log.Log> = [];
        let pace = narrowed(unknown, to - from + 1n, refusal);
        for (let cursor = from; cursor <= to;) {
          const read = yield* piece(
            (fromBlock, toBlock) => logsIn(criteria, { fromBlock, toBlock }),
            cursor,
            to,
            pace,
          );
          logs.push(...read.value);
          cursor = read.toBlock + 1n;
          pace = read.pace;
        }
        return logs;
      }),
    ),
  );
