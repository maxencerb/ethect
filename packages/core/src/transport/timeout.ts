/**
 * How long a node has to answer. It is asked of each node by the transport that goes to it,
 * over HTTP, WebSocket and IPC: a fallback then moves on from one that is silent. A wallet has
 * no limit, since its user is thinking, and neither has a subscription once the node took it.
 */
import { Context, Duration, Effect, Option } from "effect";
import { TransportError } from "../errors/TransportError.ts";
import type { Error } from "./service.ts";
import type { Through } from "./through.ts";

const standard = Duration.seconds(30);

/**
 * How long a node has to answer one request, its body included: 30 seconds by default, and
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

/** A way to send calls to the node `name`, each with the time it has. */
export const limited =
  (name: string): Through =>
  (request) =>
  (method, params) =>
    Effect.flatMap(Timeout, (input) => {
      const duration = Option.getOrElse(Duration.fromInput(input), () => standard);
      return Duration.isFinite(duration)
        ? Effect.timeoutOrElse(request(method, params), {
            duration,
            orElse: (): Effect.Effect<never, Error> =>
              Effect.fail(
                new TransportError({
                  reason: { _tag: "Timeout" },
                  message: `${name} did not answer ${method} within ${Duration.format(duration)}`,
                }),
              ),
          })
        : request(method, params);
    });
