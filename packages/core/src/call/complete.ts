/**
 * A reader, from how its requests reach the node: the read of a call goes with it, so that a
 * call run as an effect finds all it needs in the reader of its context. The read is the same
 * for every reader: this is the one place it is given.
 */
import { Layer } from "effect";
import type * as Call from "./Call.ts";
import { readOf } from "./read.ts";
import { Reader } from "./Reader.ts";

/** How a reader's requests reach the node: what a reader of your own is made of. */
export type How = Omit<Call.Reader, "read">;

/** A reader: how its requests reach the node, and the read of a call. */
export const complete = (how: How): Call.Reader => ({ ...how, read: readOf(how) });

/**
 * Layer: a reader of your own, from how a request reaches the node: another aggregator, a reader a
 * test counts the requests of. `call` reads one request, `callMany` several at once, and gives one
 * answer per request, in order (`Call.all` uses it when it is there).
 *
 * One that wraps another takes the inner reader from its context, passes each request on to
 * it, and is given the inner reader's layer:
 *
 * ```ts
 * const Counted = Layer.unwrap(
 *   Effect.gen(function* () {
 *     const inner = yield* Call.Reader
 *     return Call.reader({
 *       call: (request) => Effect.andThen(Effect.sync(() => count++), inner.call(request)),
 *       ...(inner.callMany && {
 *         callMany: (requests: ReadonlyArray<Call.Request>) =>
 *           Effect.andThen(Effect.sync(() => (count += requests.length)), inner.callMany!(requests)),
 *       }),
 *     })
 *   }),
 * ).pipe(Layer.provide(Call.direct))
 * ```
 *
 * ```text
 * service   gives Call.Reader
 * RPC       what `call` and `callMany` send
 * ```
 */
export const reader = (how: How): Layer.Layer<Call.Reader> => Layer.succeed(Reader)(complete(how));
