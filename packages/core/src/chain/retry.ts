/** Going on after a node that failed: one rule for the blocks and for the events. */
import { Context, Effect, Schedule, Stream } from "effect";
import type { Error } from "../transport/service.ts";

/**
 * Reference: when a stream of blocks or of events asks again after a node that failed, and goes on
 * after the last block or event it gave. By default never: the failure ends the stream.
 *
 * ```ts
 * Block.watch.pipe(Stream.provideService(Block.Retry, Schedule.spaced("5 seconds")));
 * ```
 *
 * - The schedule is given the failure, and starts over with each block, event or page that comes.
 * - Once the schedule ends, the stream fails with the last failure.
 * - What no pause changes ends the stream at once: a method the node does not have, a key it
 *   refuses (HTTP 401 and 403), a node on another chain, a transport whose layer was released.
 *
 * A transport of your own that reads one way and pushes another has one case more: while the socket
 * is open and the reads find no node, they are made again without this schedule.
 *
 * It comes after `Transport.Retries`, which sends one request again. The option `retry` of
 * `Ev.watch` and `Ev.pages` sets it for one stream.
 */
export const Retry: Context.Reference<Schedule.Schedule<unknown, Error> | undefined> =
  Context.Reference<Schedule.Schedule<unknown, Error> | undefined>("@ethect/core/Block/Retry", {
    defaultValue: () => undefined,
  });

/** What a node, or its transport, answers for good. */
const settled: ReadonlySet<string> = new Set([
  "Closed",
  "WrongChain",
  "MethodNotFound",
  "MethodNotSupported",
  "UnsupportedMethod",
]);

/** Whether a node that failed so may answer after a pause. */
const mayPass = (error: Error): boolean => {
  const { reason } = error;
  const status =
    error._tag === "RpcError"
      ? error.http?.status
      : reason._tag === "HttpStatus"
        ? reason.status
        : undefined;
  return !settled.has(reason._tag) && status !== 401 && status !== 403;
};

/** The schedule of {@link Retry}, over what a stream fails with. Another failure ends it. */
const patient = <E extends { readonly _tag: string }>(
  schedule: Schedule.Schedule<unknown, Error>,
): Schedule.Schedule<unknown, E> =>
  Schedule.while(
    schedule,
    ({ input }) => (input._tag === "RpcError" || input._tag === "TransportError") && mayPass(input),
  ) as Schedule.Schedule<unknown, never> as Schedule.Schedule<unknown, E>;

/**
 * Runs a stream again after a node that failed, as {@link Retry} says. The stream says itself where
 * it goes on from: it is made with a memory that outlives a run. What it is made of does not run
 * again on its own: the pauses would be counted twice.
 */
export const again = <A, E extends { readonly _tag: string }, R>(
  stream: Stream.Stream<A, E, R>,
): Stream.Stream<A, E, R> =>
  Stream.unwrap(
    Effect.map(Retry, (schedule) =>
      schedule === undefined
        ? stream
        : stream.pipe(Stream.provideService(Retry, undefined), Stream.retry(patient<E>(schedule))),
    ),
  );

/** Asks a node again after it failed, as {@link Retry} says. */
export const asked = <A, E extends { readonly _tag: string }, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.flatMap(Retry, (schedule) =>
    schedule === undefined ? effect : Effect.retry(effect, patient<E>(schedule)),
  );
