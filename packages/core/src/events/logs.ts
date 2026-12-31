import { Effect } from "effect";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { TransportError } from "../errors/TransportError.ts";
import { stayingHere } from "../internal/onChain.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Transport from "../transport/service.ts";
import { bound, heightOf } from "./blocks.ts";
import { criteriaFor, logsIn } from "./criteria.ts";
import * as Pace from "./range.ts";

/** A range end named by hash. Hashes on the wire decode to lowercase. */
const named = (end: BlockId.BlockId | undefined) =>
  typeof end === "object" && "blockHash" in end
    ? {
        blockHash: end.blockHash.toLowerCase() as Hash.Hash,
        requireCanonical: end.requireCanonical,
      }
    : undefined;

const otherBlock = (blockHash: Hash.Hash) =>
  Effect.fail(
    new TransportError({
      reason: { _tag: "MalformedResponse", body: null },
      message: `The node was asked for the logs of block ${blockHash}, and gave those of another one`,
    }),
  );

/**
 * What the compiler says of a key that is no option: the type of such a key is a sentence. It is
 * `never` for a value of type `any`, which fits a sentence too.
 */
type Unknown<O, Known> = {
  readonly [K in Exclude<keyof O, Known>]: unknown extends O[K]
    ? never
    : K extends "blockHash"
      ? "`blockHash` is no option of Ev.logs: give { blockHash } to `fromBlock` and to `toBlock`"
      : K extends "after" | "confirmations" | "interval" | "retry"
        ? `\`${K}\` is no option of Ev.logs: Ev.pages takes it`
        : `\`${K & string}\` is no option of Ev.logs`;
};

/**
 * Past events, in one array. It is one `eth_getLogs` when the node reads the range. A range it
 * refuses is asked in pieces it accepts, one request each, or as wide as `maxRange` says.
 *
 * With `{ blockHash }` at both ends it is that block, and still that one after a reorg replaced it.
 */
export const logs: <
  const E extends Ev.Events,
  O extends Ev.Filter<E> & Unknown<O, keyof Ev.Filter<E>> = Ev.Filter<E>,
>(
  events: E,
  filter?: O,
) => Effect.Effect<
  ReadonlyArray<Ev.Of<E>>,
  Transport.Error | AbiError | Ev.FilterError<E>,
  Transport.Transport
> = Effect.fnUntraced(function* <const E extends Ev.Events>(events: E, filter: Ev.Filter<E> = {}) {
  const criteria = yield* criteriaFor(events, filter);
  if (criteria === undefined) return [];
  const first = named(filter.fromBlock);
  const last = named(filter.toBlock);
  const from = first?.blockHash;
  const to = last?.blockHash;
  if (from !== undefined && from === to) {
    // A reorg can replace the block between checking it and asking for the logs.
    if (first?.requireCanonical || last?.requireCanonical) yield* heightOf({ blockHash: from });
    const logs = yield* logsIn(criteria, { blockHash: from });
    if (logs.some((log) => (log.blockHash ?? from) !== from)) return yield* otherBlock(from);
    return Ev.decode(events, logs);
  }
  const [fromBlock, toBlock] = yield* Effect.all([bound(filter.fromBlock), bound(filter.toBlock)]);
  const logs = yield* Pace.between(criteria, fromBlock, toBlock).pipe(
    Effect.provideService(Pace.Most, Pace.mostOf(filter.maxRange)),
  );
  // A range goes by number. Its logs can still tell us that an end has changed.
  if (from && logs.some((log) => log.blockNumber === fromBlock && log.blockHash !== from))
    return yield* otherBlock(from);
  if (to && logs.some((log) => log.blockNumber === toBlock && log.blockHash !== to))
    return yield* otherBlock(to);
  return Ev.decode(events, logs);
}, stayingHere);
