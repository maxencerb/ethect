/**
 * How long a node has to answer. It is asked of each node by the transport that goes to it,
 * over HTTP, WebSocket and IPC: a fallback then moves on from one that is silent. A wallet has
 * no limit, since its user is thinking, and neither has a subscription once the node took it.
 */
import { Clock, Context, Duration, Effect, Option } from "effect";
import { TransportError } from "../errors/TransportError.ts";
import type { Error } from "./service.ts";
import type { Through } from "./through.ts";

/** The time a node has when nothing is said. */
export const standard = Duration.seconds(30);

/**
 * Reference: how long a node has to answer one request, its body included: 30 seconds by default, and
 * `"Infinity"` for no limit. It is read where the request is made, so one call may have more.
 *
 * ```ts
 * Debug.traceTransaction(hash).pipe(Effect.provideService(Transport.Timeout, "5 minutes"));
 * ```
 *
 * A request that runs out of it fails with the reason `Timeout`, and is not sent again by
 * default: the node may still be working on it.
 */
export const Timeout: Context.Reference<Duration.Input> = Context.Reference<Duration.Input>(
  "@ethect/core/Transport/Timeout",
  { defaultValue: () => standard },
);

/**
 * What the node `name` answers to `method`, in the time whoever asks gives it. With `since`,
 * the time that passed since then is already spent.
 */
export const within = <A>(
  name: string,
  method: string,
  answer: Effect.Effect<A, Error>,
  since?: number,
): Effect.Effect<A, Error> =>
  Effect.flatMap(Timeout, (input) => {
    const allowed = Option.getOrElse(Duration.fromInput(input), () => standard);
    if (!Duration.isFinite(allowed)) return answer;
    const inTime = (duration: Duration.Duration) =>
      Effect.timeoutOrElse(answer, {
        duration,
        orElse: (): Effect.Effect<never, Error> =>
          Effect.fail(
            new TransportError({
              reason: { _tag: "Timeout" },
              message: `${name} did not answer ${method} within ${Duration.format(allowed)}`,
            }),
          ),
      });
    return since === undefined
      ? inTime(allowed)
      : Effect.flatMap(Clock.currentTimeMillis, (now) =>
          inTime(Duration.subtract(allowed, Duration.millis(now - since))),
        );
  });

/** A way to send calls to the node `name`, each with the time it has. */
export const limited =
  (name: string): Through =>
  (request) =>
  (method, params) =>
    within(name, method, request(method, params));
