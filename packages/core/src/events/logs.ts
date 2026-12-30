import { Effect, type Types } from "effect";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { TransportError } from "../errors/TransportError.ts";
import { stayingHere } from "../internal/onChain.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Transport from "../transport/service.ts";
import { bound } from "./blocks.ts";
import { type Criteria, criteriaFor, logsIn } from "./criteria.ts";
import * as Range from "./range.ts";

/** The hash of the block a filter is about, when both of its ends name that one by its hash. */
const hashOf = ({ fromBlock, toBlock }: Ev.Filter<Ev.Events>): Hash.Hash | undefined =>
  typeof fromBlock === "object" &&
  typeof toBlock === "object" &&
  "blockHash" in fromBlock &&
  "blockHash" in toBlock &&
  fromBlock.blockHash === toBlock.blockHash &&
  // the ends of a range are on the chain
  !(fromBlock.requireCanonical || toBlock.requireCanonical)
    ? (fromBlock.blockHash.toLowerCase() as Hash.Hash)
    : undefined;

/** The logs of one block, whether the chain still has it or replaced it. */
const logsOf = (criteria: Criteria, blockHash: Hash.Hash) =>
  Effect.filterOrFail(
    logsIn(criteria, { blockHash }),
    (logs) => logs.every((log) => (log.blockHash ?? blockHash) === blockHash),
    () =>
      new TransportError({
        reason: { _tag: "MalformedResponse", body: null },
        message: `The node was asked for the logs of block ${blockHash}, and gave those of another one`,
      }),
  );

/**
 * Past events, in one array. It is one `eth_getLogs` when the node reads the range. A range it
 * refuses is asked in pieces it accepts, one request each, or as wide as `maxRange` says.
 *
 * With `{ blockHash }` at both ends it is that block, and still that one after a reorg replaced it.
 */
export const logs: <
  const E extends Ev.Events,
  O extends Types.NoExcessProperties<Ev.Filter<E>, O> = Ev.Filter<E>,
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
  const hash = hashOf(filter);
  if (hash !== undefined) return Ev.decode(events, yield* logsOf(criteria, hash));
  const [fromBlock, toBlock] = yield* Effect.all([bound(filter.fromBlock), bound(filter.toBlock)]);
  const logs = yield* Range.between(criteria, fromBlock, toBlock).pipe(
    Effect.provideService(Range.Most, Range.mostOf(filter.maxRange)),
  );
  return Ev.decode(events, logs);
}, stayingHere);
