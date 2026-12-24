/** A range of blocks, read in pieces as wide as the node accepts. */
import { Effect } from "effect";
import type { RpcError } from "../errors/RpcError.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Log from "../rpc/shapes/chain/Log.ts";
import { isServerError, isTransient, refusesAll } from "../transport/failures.ts";
import { Retries } from "../transport/retries.ts";
import type { Error, Transport } from "../transport/service.ts";
import { numberOf } from "./blocks.ts";
import { type Criteria, logsIn } from "./criteria.ts";
import * as Refusals from "./refusals.ts";

/**
 * How wide the pieces of a range are. Nothing of it is known until the node
 * refused a range.
 *
 * - `width`: how many blocks the next piece asks for.
 * - `threshold`: the width that worked after the last refusal. From there on
 *   a piece is only a little wider than the one before.
 * - `most`: the most the node reads at once, when it said so.
 */
export interface Pace {
  readonly width: bigint | undefined;
  readonly threshold: bigint | undefined;
  readonly most: bigint | undefined;
}

/** Nothing is known of the node: a range is asked for at once. */
export const unknown: Pace = { width: undefined, threshold: undefined, most: undefined };

const least = (a: bigint, b: bigint | undefined) => (b === undefined || a < b ? a : b);

/**
 * After a piece as wide as the pace allowed was read: the next one is wider.
 *
 * The first width that works after a refusal is a threshold. Below it the next
 * piece is twice as wide. From it on, an eighth wider: the node refused a
 * width not far above, and is asked for it again one step at a time. Never
 * more than what the node said it reads.
 */
const widened = ({ width, threshold = width, most }: Pace): Pace => {
  if (width === undefined || threshold === undefined) return unknown;
  const wider = width < threshold ? width * 2n : width + (width / 8n || 1n);
  return { width: least(wider, most), threshold, most };
};

/**
 * After the node refused `asked` blocks: the next piece is half as wide, and
 * the width that then works is the threshold.
 *
 * - Refused for the number of blocks: that many are never asked for again.
 *   When the node says its limit, the pieces are that wide at once.
 * - Any other refusal is taken as too many logs in these blocks: this piece is
 *   narrower, and the next ones grow back.
 */
export const narrowed = (pace: Pace, asked: bigint, refusal: RpcError): Pace => {
  const half = asked / 2n;
  const blocks = Refusals.of(refusal);
  if (blocks === undefined) return { width: half, threshold: undefined, most: pace.most };
  const { limit } = blocks;
  const most = limit !== undefined && limit >= 1n && limit < asked ? limit : half;
  return { width: most, threshold: undefined, most };
};

/**
 * Whether a refusal is of the range: fewer blocks may be read. A node that is over its rate, or
 * whose server asks for a key, would refuse them too, one request for each. What it says of
 * blocks in words is believed, whatever the HTTP status. So is an answer that came with a 5xx: a
 * node that ran out of time over a range says it so.
 */
const isOfRange = (error: Error): error is RpcError =>
  error._tag === "RpcError" &&
  (!refusesAll(error) || isServerError(error) || Refusals.of(error) !== undefined);

const isWorthAsking = (error: Error): boolean =>
  isTransient(error) && !(error._tag === "RpcError" && isServerError(error));

/**
 * Reads several blocks. An answer with a 5xx is not asked for again as it is, unless the program
 * says so: it is asked for in fewer blocks, which is the better guess.
 */
const several = <A, R>(read: Effect.Effect<A, Error, R>): Effect.Effect<A, Error, R> =>
  Effect.updateService(read, Retries, ({ when = isWorthAsking, schedule }) => ({
    when,
    ...(schedule !== undefined && { schedule }),
  }));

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
 * to one block. One block that fails is the failure, and so is an error that is
 * not about the range: a rate limit, a server that refuses any request.
 */
export const piece = <A, R>(
  read: (from: bigint, to: bigint) => Effect.Effect<A, Error, R>,
  from: bigint,
  to: bigint,
  pace: Pace,
): Effect.Effect<Piece<A>, Error, R> => {
  const end = pace.width === undefined ? to : least(from + pace.width - 1n, to);
  // a piece the end of the range cut short says nothing of what the node reads
  const full = pace.width !== undefined && end - from + 1n === pace.width;
  return (end > from ? several(read(from, end)) : read(from, end)).pipe(
    Effect.map((value) => ({ value, toBlock: end, pace: full ? widened(pace) : pace })),
    Effect.catchIf(isOfRange, (refusal) =>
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
  several(
    logsIn(criteria, {
      ...(fromBlock !== undefined && { fromBlock }),
      ...(toBlock !== undefined && { toBlock }),
    }),
  ).pipe(
    Effect.catchIf(
      isOfRange,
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
