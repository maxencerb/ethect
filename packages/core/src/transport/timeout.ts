/**
 * How long a node has to answer. It is asked of each node by the transport that goes to it,
 * over HTTP, WebSocket and IPC: a fallback then moves on from one that is silent. A wallet has it
 * for what only reads. What may ask its user has no limit, and neither has a subscription once the
 * node took it.
 */
import { Context, Duration, Effect, Option } from "effect";
import { TransportError } from "../errors/TransportError.ts";
import { asDuration } from "../internal/duration.ts";
import * as Now from "../internal/now.ts";
import type { Error } from "./service.ts";
import type { Through } from "./through.ts";

/** The time a node has when nothing is said. */
const standard = Duration.seconds(30);

/** A node, as the transport that goes to it knows it. */
export interface Node {
  /** What a failure or a member of a merged transport calls it: a host, never a secret. */
  readonly name: string;
  /** The time it has to answer when whoever asks says nothing. Left out, 30 seconds. */
  readonly timeout?: Duration.Input | undefined;
  /**
   * Writes an answer without what the node was asked with, its URL and its headers: a node may repeat
   * them. It is the answer itself where it repeats nothing. For a failure that keeps an answer, in the
   * context of the call it is of.
   */
  readonly clean?: ((answer: unknown, call: Context.Context<never>) => unknown) | undefined;
}

/**
 * Reference: how long a node has to answer one request, its body included, and `"Infinity"` for no
 * limit. A wallet has it for reads alone: a signature or a send through one waits for its user, and
 * `Effect.timeout` or the `timeout` of `Tx.send` is what ends that.
 *
 * It is read where the request is made, so one call may have more. Where it is not provided, a node
 * has the `timeout` its transport was given, and 30 seconds without one.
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
 * What `node` answers to `method`, in the time whoever asks gives it, or else in its own. With
 * `since`, a time of `Now.now`, what passed since then is already spent.
 */
export const within = <A>(
  { name, timeout = standard }: Node,
  method: string,
  answer: Effect.Effect<A, Error>,
  since?: number,
): Effect.Effect<A, Error> =>
  Effect.contextWith((context: Context.Context<never>) => {
    // without the default of the reference: only what a program said comes before the node's own
    const input = Context.getOrUndefined(context, Timeout) ?? timeout;
    const allowed = Option.getOrElse(asDuration(input), () => standard);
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
      : Effect.flatMap(Now.now, (now) =>
          inTime(Duration.subtract(allowed, Duration.millis(now - since))),
        );
  });

/** A way to send calls to `node`, each with the time it has. */
export const limited =
  (node: Node): Through =>
  (request) =>
  (method, params) =>
    within(node, method, request(method, params));
