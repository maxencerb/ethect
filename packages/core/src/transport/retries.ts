/**
 * Asking a node again. The layer of a chain does it, around all that is piped into the chain:
 * a fallback moves on to the next node at once, and a pause is made when every node failed.
 *
 * ```text
 * a read                     again when `while` says so, after each pause of `schedule`
 * a filter, a subscription   again when the node refused it for its rate, and did not run it
 * anything else              once: it may send, sign or ask a person, and may have arrived
 * the server asks to wait    that long at least, up to 10 seconds. Longer fails at once
 * ```
 */
import { Context, Duration, Effect, Schedule } from "effect";
import { isRateLimited, isTransient } from "./failures.ts";
import { isHeld, isRead } from "./methods.ts";
import type { Error } from "./service.ts";
import type { Through } from "./through.ts";
import { pause, spread } from "./together.ts";

/**
 * How the layer of a chain sends a failed request again, in the words of `Effect.retry`: see the
 * reference of the same name.
 */
export interface Retries {
  /**
   * Which failures. By default {@link isTransient}: the node is over its rate, was not
   * reached, or its server is in trouble. Only what reads is ever sent again.
   */
  readonly while?: (error: Error) => boolean;
  /** @deprecated It is `while`, as `Effect.retry` has it. */
  readonly when?: "It is `while`, as `Effect.retry` has it";
  /**
   * The pauses, and how many. It is given the failure. By default 3 pauses: 250 ms, 500 ms
   * and 1 s, each up to a fifth shorter or longer.
   */
  readonly schedule?: Schedule.Schedule<unknown, Error>;
}

/**
 * Reference: which failed requests the layer of a chain sends again, and after which pauses. It is
 * read where the request is made: for one call, a part of a program, or all of it.
 *
 * ```ts
 * quote.pipe(Effect.provideService(Transport.Retries, { while: () => false })); // asked once
 *
 * Layer.succeed(Transport.Retries, {
 *   schedule: Schedule.max([Schedule.exponential("500 millis"), Schedule.recurs(8)]),
 * });
 * ```
 *
 * By default a failure that {@link isTransient} is tried 3 more times, after 250 ms, 500 ms
 * and 1 s, each up to a fifth shorter or longer. A method that sends, signs or asks a person
 * is never sent to the same node again, whatever this says.
 */
export const Retries: Context.Reference<Retries> = Context.Reference<Retries>(
  "@ethect/core/Transport/Retries",
  { defaultValue: () => ({}) },
);

const pauses = Schedule.max([Schedule.exponential("250 millis"), Schedule.recurs(3)]).pipe(
  Schedule.modifyDelay(({ duration, input }) => spread(duration, input as Error)),
);

/** The longest a server is waited for when it says how long. */
const patience = Duration.seconds(10);

/** The failures that no pause changes: a layer that was released, a node on another chain. */
const settled: ReadonlySet<string> = new Set(["Closed", "WrongChain"]);

/** How long the server asks to wait. */
const askedFor = (error: Error): Duration.Duration => {
  const http =
    error._tag === "RpcError"
      ? error.http
      : error.reason._tag === "HttpStatus"
        ? error.reason
        : undefined;
  return http?.retryAfter ?? Duration.zero;
};

/** Sends calls again as `Retries` says, for one transport. */
export const patient: Through = (request) => (method, params) => {
  const read = isRead(method);
  if (!read && !isHeld(method)) return request(method, params);
  // Nothing is read of the settings for a call that is answered.
  return Effect.catch(request(method, params), (first) =>
    Effect.flatMap(Retries, ({ while: isWorthIt = isTransient, schedule = pauses }) => {
      const again = (error: Error): boolean =>
        (read || isRateLimited(error)) &&
        !settled.has(error.reason._tag) &&
        Duration.isLessThanOrEqualTo(askedFor(error), patience) &&
        isWorthIt(error);
      if (!again(first)) return Effect.fail(first);
      let failed: Error | undefined = first;
      // The first try was made: the schedule is given its failure, and paces the others.
      const next = Effect.suspend(() => {
        if (failed === undefined) return request(method, params);
        const error = failed;
        failed = undefined;
        return Effect.fail(error);
      });
      return Effect.retry(next, {
        while: again,
        schedule: Schedule.modifyDelay(schedule, ({ duration, input }) =>
          pause(Duration.max(duration, askedFor(input as Error)), input as Error),
        ),
      });
    }),
  );
};
