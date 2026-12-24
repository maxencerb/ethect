import { Data, Effect, Stream } from "effect";
import * as Block from "../../chain/Block.ts";
import { ask } from "../../internal/ask.ts";
import { unserved } from "../../internal/unserved.ts";
import { getFilterChanges, newFilter, uninstallFilter } from "../../rpc/namespaces/eth/filters.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import { isRateLimited } from "../../transport/failures.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { remembered } from "../blocks.ts";
import type { Asked, Source } from "../Source.ts";
import * as Given from "./given.ts";
import { polled } from "./polling.ts";

/** How a filter ends when the node does not have it: it has no filters, or it stopped answering for this one. */
class Lost extends Data.TaggedError("Lost")<{
  /** Whether the node answered for it before: it kept the filter for a time, and can keep another. */
  readonly kept: boolean;
}> {}

/** When a node that does not push is asked again: at every interval, or by default with every new block. */
const ticks = Stream.unwrap(
  Effect.gen(function* () {
    const every = yield* Block.Interval;
    return every === "auto" ? Stream.as(Block.watch, undefined) : Stream.tick(every);
  }),
);

/** What a filter collected: logs for a filter of logs, where another kind collects hashes. */
const logsOf = (changes: ReadonlyArray<Hash.Hash | Log.Log>) =>
  changes.filter((change): change is Log.Log => typeof change === "object");

/**
 * The logs a filter of the node collects, asked for at every tick.
 *
 * - Each filter starts with what it did not see, asked for once the node has
 *   the filter: the logs that were given and that the chain replaced
 *   meanwhile, taken back, then the logs of the last blocks read and of every
 *   block since.
 * - A filter the node forgets is replaced by a new one.
 * - A node that has no filters, or that forgets one before answering for it
 *   once, is polled from then on.
 */
export const installed = (
  asked: Asked,
  given: Given.Given,
): Stream.Stream<Log.Log, Error, Transport> => {
  const { fromBlock: _, ...criteria } = asked;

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
            Effect.map((changes) => {
              kept = true;
              return logsOf(changes);
            }),
            // whatever else the node says, it no longer answers for this filter
            Effect.catchIf(
              (error) => error._tag === "RpcError" && !isRateLimited(error),
              () => Effect.fail(new Lost({ kept })),
            ),
          ),
        ),
        Stream.flattenIterable,
      );
      return Stream.concat(Stream.fromIterableEffect(given.missed(criteria)), changes);
    }),
  );

  // Polling takes over a little before where the filter left: it then knows the logs that were
  // just given, and takes them back if a reorg replaces their blocks. None is given twice.
  const polling = Stream.suspend(() => {
    const back = given.next() - BigInt(remembered);
    return polled({ ...asked, fromBlock: back < asked.fromBlock ? asked.fromBlock : back });
  });
  const filters: Stream.Stream<Log.Log, Error, Transport> = one.pipe(
    Stream.catchTag("Lost", (lost) => (lost.kept ? filters : polling)),
  );
  return filters;
};

/** `eth_newFilter`, then `eth_getFilterChanges` at every interval. */
export const filter: Source = {
  logs: (asked) =>
    Stream.suspend(() => {
      const given = Given.from(asked.fromBlock);
      return Stream.filter(installed(asked, given), given.fresh);
    }),
};
