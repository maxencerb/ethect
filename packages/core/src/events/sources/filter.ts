import { Data, Effect, Stream } from "effect";
import * as Block from "../../chain/Block.ts";
import { ask } from "../../internal/ask.ts";
import { unserved } from "../../internal/unserved.ts";
import { getFilterChanges, newFilter, uninstallFilter } from "../../rpc/namespaces/eth/filters.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import { isRateLimited } from "../../transport/failures.ts";
import type { Transport } from "../../transport/service.ts";
import { isAsked } from "../criteria.ts";
import type { Asked, Source } from "../Source.ts";
import type { Failure } from "../reading.ts";
import * as Given from "./given.ts";

/**
 * How a filter ends when the node does not have it: it has no filters, or it stopped answering for
 * this one.
 */
class Lost extends Data.TaggedError("Lost")<{
  /**
   * Whether the node answered for it before: it kept the filter for a time, and can keep another.
   */
  readonly kept: boolean;
}> {}

/**
 * When a node that does not push is asked again: at every interval, or by default with every new
 * block.
 */
const ticks = Stream.unwrap(
  Effect.gen(function* () {
    const every = yield* Block.Interval;
    return every === "auto" ? Stream.as(Block.watch, undefined) : Stream.tick(every);
  }),
);

/**
 * The logs a filter of the node collects, asked for at every tick.
 *
 * - Each filter starts with what it did not see, read once the node has the
 *   filter.
 * - A filter the node forgets is replaced by a new one. So is one that gives what was not asked
 *   for: it is another filter, on another node, that has the same id. What this one collected is
 *   not in the answer, and is read.
 * - A node that has no filters, or that forgets one before answering for it
 *   once, is polled from then on.
 */
export const installed = (
  asked: Asked,
  given: Given.Given,
): Stream.Stream<Given.Told, Failure, Transport> => {
  const { fromBlock: _, ...criteria } = asked;
  const matches = isAsked(criteria);
  // hashes are what a filter of blocks or of transactions collects
  const isOwn = (changes: ReadonlyArray<Hash.Hash | Log.Log>): changes is ReadonlyArray<Log.Log> =>
    changes.every((change) => typeof change === "object" && matches(change));

  /** One filter, removed from the node when the stream leaves it. */
  const one = Stream.unwrap(
    Effect.gen(function* () {
      const install = ask(newFilter(criteria)).pipe(
        // a node, or a wallet in front of one, that has no such method has no filters
        Effect.catchIf(unserved, () => Effect.fail(new Lost({ kept: false }))),
      );
      const id = yield* Effect.acquireRelease(install, (id) =>
        // asked and not waited for: a stream ends at once, also when the node is away
        uninstallFilter(id).pipe(Effect.timeout("10 seconds"), Effect.ignore, Effect.forkDetach),
      );
      let kept = false;
      const changes = ticks.pipe(
        Stream.mapEffect(() =>
          ask(getFilterChanges(id)).pipe(
            // whatever else the node says, it no longer answers for this filter
            Effect.catchIf(
              (error) => error._tag === "RpcError" && !isRateLimited(error),
              () => Effect.fail(new Lost({ kept })),
            ),
            Effect.flatMap((changes) => {
              if (!isOwn(changes)) return Effect.fail(new Lost({ kept }));
              kept = true;
              return Effect.succeed(changes);
            }),
          ),
        ),
        Stream.flattenIterable,
      );
      return Given.readThen(asked, given, () => changes);
    }),
  );

  const filters: Stream.Stream<Given.Told, Failure, Transport> = one.pipe(
    Stream.catchTag("Lost", (lost) => (lost.kept ? filters : Given.read(asked, given))),
  );
  return filters;
};

/** `eth_newFilter`, then `eth_getFilterChanges` with each new block, or at every interval. */
export const filter: Source = Given.source(installed);
