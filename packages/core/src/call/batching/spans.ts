/**
 * What the requests of a group take from the readers they are made for: the
 * span they are made in, and how the hex of their answers is checked.
 *
 * ```text
 * every read in one span   a read alone, or the reads one caller forked: the requests are its children
 * reads in several spans   the requests are no reader's own: no parent, and a link to each reader's span
 * no read in a span        no parent, and no link
 *
 * a reader asks `"strict"` the answer is every reader's: its hex is checked in full (`Hex.Check`)
 * none does                by shape
 * ```
 *
 * A read that joins the same read on its way through the memory of its function, or is
 * answered from it, is not in the group: it gets the answer as the reader that asked the node
 * had it checked. A program that reads under `Hex.withCheck("strict")` and shares a function
 * with reads that do not gets their answers as they were checked.
 */
import { Context, Effect, Option, Tracer } from "effect";
import * as Hex from "../../primitives/Hex.ts";
import type { Transport } from "../../transport/service.ts";

/**
 * Makes the requests of an effect in the span of the readers whose contexts
 * these are, their answers checked as the strictest of them asks.
 */
export const ofReaders =
  (contexts: ReadonlyArray<Context.Context<never>>) =>
  <A, E>(effect: Effect.Effect<A, E, Transport>): Effect.Effect<A, E, Transport> => {
    const made = inSpanOf(contexts, effect);
    // the group runs in the context of one of its readers: by shape unless one says otherwise
    return contexts.some((context) => Context.get(context, Hex.Check) === "strict")
      ? Effect.provideService(made, Hex.Check, "strict")
      : made;
  };

const inSpanOf = <A, E>(
  contexts: ReadonlyArray<Context.Context<never>>,
  effect: Effect.Effect<A, E, Transport>,
): Effect.Effect<A, E, Transport> => {
  const spans = new Set(
    contexts.map((context) => Option.getOrUndefined(Context.getOption(context, Tracer.ParentSpan))),
  );
  const [only] = spans;
  if (spans.size === 1 && only !== undefined)
    return Effect.provideService(effect, Tracer.ParentSpan, only);
  const alone = Effect.updateContext(effect, (context: Context.Context<Transport>) =>
    Context.omit(Tracer.ParentSpan)(context),
  );
  spans.delete(undefined);
  return spans.size === 0
    ? alone
    : Effect.linkSpans(alone, Array.from(spans) as Array<Tracer.AnySpan>);
};
