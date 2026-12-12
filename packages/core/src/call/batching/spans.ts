/**
 * The span the requests of a group are made in: that of its readers when they
 * share one, else none, with a link to each.
 *
 * ```text
 * every read in one span   a read alone, or the reads one caller forked: the requests are its children
 * reads in several spans   the requests are no reader's own: no parent, and a link to each reader's span
 * no read in a span        no parent, and no link
 * ```
 */
import { Context, Effect, Option, Tracer } from "effect";
import type { Transport } from "../../transport/service.ts";

/** Makes the requests of an effect in the span of the readers whose contexts these are. */
export const ofReaders =
  (contexts: ReadonlyArray<Context.Context<never>>) =>
  <A, E>(effect: Effect.Effect<A, E, Transport>): Effect.Effect<A, E, Transport> => {
    const spans = new Set(
      contexts.map((context) =>
        Option.getOrUndefined(Context.getOption(context, Tracer.ParentSpan)),
      ),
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
