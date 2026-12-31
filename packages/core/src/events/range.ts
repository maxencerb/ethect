/** A range of blocks, read in pieces as wide as the node accepts. */
import { Context, Effect } from "effect";
import type { RpcError } from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import { smaller } from "../internal/bigint.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Log from "../rpc/shapes/chain/Log.ts";
import { isServerError, isTransient, refusesAll } from "../transport/failures.ts";
import { Retries } from "../transport/retries.ts";
import type { Error, Transport } from "../transport/service.ts";
import { numberOf } from "../internal/blockAt.ts";
import { type Criteria, logsIn, type Span } from "./criteria.ts";
import * as Refusals from "./refusals.ts";

/**
 * How wide the pieces of a range are. Nothing of it is known until the node
 * refused a range.
 *
 * - `width`: how many blocks the next piece asks for.
 * - `most`: the most one piece asks for, as the program said.
 * - `learned`: the most the node reads at once, as it said or as a refusal let
 *   guess. It is forgotten after a while: another node may answer now.
 */
export interface Pace {
  readonly width: bigint | undefined;
  readonly most: bigint | undefined;
  readonly learned: { readonly most: bigint; readonly pieces: number } | undefined;
}

/** Nothing is known of the node: a range is asked for at once. */
export const unknown: Pace = { width: undefined, most: undefined, learned: undefined };

/**
 * After how many pieces what was learned of a node is forgotten: one refusal in as many is cheap.
 */
const memory = 100;

/** The most blocks one request asks for, when the program says so. */
export const Most: Context.Reference<bigint | undefined> = Context.Reference<bigint | undefined>(
  "@ethect/core/Ev/Most",
  { defaultValue: () => undefined },
);

/** `maxRange` as a number of blocks: a whole one, from 1 on. Anything else is no limit. */
export const mostOf = (maxRange: number | undefined): bigint | undefined =>
  maxRange === undefined || !Number.isFinite(maxRange) || maxRange < 1
    ? undefined
    : BigInt(Math.floor(maxRange));

/** The pace a range starts with: at once, or no wider than the program says. */
export const starting = (most: bigint | undefined): Pace => ({
  width: most,
  most,
  learned: undefined,
});

/**
 * After a piece as wide as the pace allowed was read: the next one is an eighth wider. The node
 * refused a width not far above, and is asked for it again one step at a time. Never more than
 * the program said, nor, until it is forgotten, more than what was learned of the node.
 */
const widened = (width: bigint, { most, learned }: Pace): Pace => {
  const kept =
    learned === undefined || learned.pieces >= memory
      ? undefined
      : { ...learned, pieces: learned.pieces + 1 };
  return {
    width: smaller(smaller(width + (width / 8n || 1n), most), kept?.most),
    most,
    learned: kept,
  };
};

/**
 * After the node refused `asked` blocks: the next piece is half as wide.
 *
 * - Refused for the number of blocks: that many are not asked for again until it is forgotten.
 *   When the node says its limit, the pieces are that wide at once.
 * - Refused for the number of blocks, with a limit that these blocks keep: it says nothing of
 *   the next pieces. This one is narrower, and the next ones grow back.
 * - Any other refusal is taken as too many logs in these blocks: the same.
 */
const narrowed = (pace: Pace, asked: bigint, refusal: RpcError): Pace => {
  const half = asked / 2n;
  const blocks = Refusals.of(refusal);
  if (blocks === undefined) return { ...pace, width: half };
  const { limit } = blocks;
  if (limit !== undefined && limit >= asked) return { ...pace, width: half };
  const most = limit !== undefined && limit >= 1n ? limit : half;
  return { ...pace, width: most, learned: { most, pieces: 0 } };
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
  Effect.updateService(read, Retries, ({ while: isWorthIt = isWorthAsking, schedule }) => ({
    while: isWorthIt,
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
  const { width } = pace;
  const end = width === undefined ? to : smaller(from + width - 1n, to);
  // a piece the end of the range cut short says nothing of what the node reads
  const next = width !== undefined && end - from + 1n === width ? widened(width, pace) : pace;
  return (end > from ? several(read(from, end)) : read(from, end)).pipe(
    Effect.map((value) => ({ value, toBlock: end, pace: next })),
    Effect.catchIf(isOfRange, (refusal) =>
      end > from
        ? piece(read, from, to, narrowed(pace, end - from + 1n, refusal))
        : Effect.fail(refusal),
    ),
  );
};

/** Whether the node, or the server in front of it, ran out of time. */
const isLate = ({ reason }: Error) =>
  reason._tag === "Timeout" ||
  (reason._tag === "HttpStatus" && (reason.status === 504 || reason.status === 524));

/**
 * The pace of a program that goes on after `asked` blocks failed. A node that ran out of time over
 * them is asked for half as many: the same ones would take as long again.
 */
export const afterFailure = (pace: Pace, asked: bigint, error: Error): Pace =>
  isLate(error) ? { ...pace, width: asked / 2n || 1n } : pace;

/**
 * The logs of several blocks. A node that ran out of time over them says nothing of why: the
 * failure names what asks for fewer.
 */
export const logsOver = (
  criteria: Criteria | undefined,
  blocks: Span,
): Effect.Effect<ReadonlyArray<Log.Log>, Error, Transport> =>
  Effect.mapError(logsIn(criteria, blocks), (error) =>
    blocks.fromBlock !== blocks.toBlock && error._tag === "TransportError" && isLate(error)
      ? new TransportError({
          reason: error.reason,
          message: `${error.message}. Fewer blocks take less time: \`maxRange\` says how many are asked for at once`,
          cause: error,
        })
      : error,
  );

/** Every log of the criteria from a block to another, a piece at a time. */
const inPieces = Effect.fnUntraced(function* (
  criteria: Criteria | undefined,
  from: bigint,
  to: bigint,
  start: Pace,
): Effect.fn.Return<ReadonlyArray<Log.Log>, Error, Transport> {
  const logs: Array<Log.Log> = [];
  let pace = start;
  for (let cursor = from; cursor <= to;) {
    const read = yield* piece(
      (fromBlock, toBlock) => logsOver(criteria, { fromBlock, toBlock }),
      cursor,
      to,
      pace,
    );
    for (const log of read.value) logs.push(log);
    cursor = read.toBlock + 1n;
    pace = read.pace;
  }
  return logs;
});

/**
 * Every log of the criteria between two blocks, in order.
 *
 * The range is asked for at once, as it is given. When the node refuses it,
 * its two ends are read for their numbers, and it is asked for in pieces. With
 * {@link Most} its ends are read first, and no piece is wider.
 */
export const between = (
  criteria: Criteria | undefined,
  fromBlock: bigint | BlockId.Tag | undefined,
  toBlock: bigint | BlockId.Tag | undefined,
): Effect.Effect<ReadonlyArray<Log.Log>, Error, Transport> =>
  Effect.gen(function* () {
    const ends = Effect.all([numberOf(fromBlock ?? "latest"), numberOf(toBlock ?? "latest")], {
      concurrency: "unbounded",
    });
    const most = yield* Most;
    if (most !== undefined) {
      const [from, to] = yield* ends;
      if (from <= to) return yield* inPieces(criteria, from, to, starting(most));
    }
    return yield* several(
      logsOver(criteria, {
        ...(fromBlock !== undefined && { fromBlock }),
        ...(toBlock !== undefined && { toBlock }),
      }),
    ).pipe(
      Effect.catchIf(
        isOfRange,
        Effect.fnUntraced(function* (refusal) {
          const [from, to] = yield* ends;
          if (to <= from) return yield* Effect.fail(refusal);
          const asked = to - from + 1n;
          return yield* inPieces(criteria, from, to, narrowed(unknown, asked, refusal));
        }),
      ),
    );
  });
