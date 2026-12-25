/** The failure of the events that is not one of a request. */
import { Data } from "effect";

/**
 * Error: the chain replaced every block that is remembered of what was given, so the events given
 * before them may be wrong too. It is another chain, such as a node of development that started
 * again, or a reorg deeper than is followed.
 *
 * No pause changes it. Forget every event that was given or saved, and start again from the first
 * block:
 *
 * ```ts
 * index.pipe(
 *   Effect.catchTag("EvReplaced", () => Effect.andThen(store.empty, index)),
 * );
 * ```
 *
 * It is no Schema: `Err.schema(Ev.Replaced)` is its Schema. `new` checks nothing, and never throws.
 */
export class EvReplaced extends Data.TaggedError("EvReplaced")<{ readonly message: string }> {}
