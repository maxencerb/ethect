/**
 * Spans and metrics for a transport: `Transport.measured`, a wrap a program asks for. A
 * program that does not name it ships none of it.
 *
 * ```text
 * a request   a span named by its method, and `requests` and `duration` when it ends
 * a failure   `failures`, and `error` on the span
 * ```
 *
 * What is written of a request is its method, the id of its chain and the name of its
 * transport. Never the URL, which can hold a key, and never the params.
 */
import { Cause, Clock, Duration, Effect, Exit, Metric, Option } from "effect";
import type { Wrap } from "./Transport.ts";
import { wrap } from "./wrap.ts";

/**
 * The metrics `Transport.measured` updates, for a program that reads them itself. Each has
 * the attributes `rpc.method`, `chain.id` and `transport`.
 */
export const metrics: {
  /** The requests that ended: answered, failed or given up. */
  readonly requests: Metric.Counter<number>;
  /** How long each one took, until it ended. */
  readonly duration: Metric.Histogram<Duration.Duration>;
  /**
   * The requests that failed, with `error` (`RpcError` or `TransportError`), and `error.code`
   * for the error of a node.
   */
  readonly failures: Metric.Counter<number>;
} = {
  requests: Metric.counter("ethect_transport_requests", {
    description: "The JSON-RPC requests a transport sent",
    incremental: true,
  }),
  duration: Metric.timer("ethect_transport_duration", {
    description: "How long a JSON-RPC request took",
  }),
  failures: Metric.counter("ethect_transport_failures", {
    description: "The JSON-RPC requests of a transport that failed",
    incremental: true,
  }),
};

/**
 * Spans and metrics, as a wrap: `base.pipe(Transport.http(url), Transport.measured)`.
 *
 * Each request is a span named by its method, with the attributes `rpc.method`, `chain.id`
 * and `transport`, and `error` when it fails. It updates {@link metrics} when it ends.
 * `transport` is the name of where the request goes, the host of a URL or `<redacted>` for a
 * secret one: neither the URL nor the params are written anywhere.
 *
 * Around one member of a `Transport.fallback` it measures that node: a request that fell
 * back shows once for each member asked. Around the fallback it measures each request of
 * the program once.
 */
export const measured: Wrap = wrap({
  request: (request, next, { chain, transport }) => {
    const about = { "rpc.method": request.method, "chain.id": String(chain.id), transport };
    const ended = (started: bigint) => (exit: Exit.Exit<unknown, { readonly _tag: string }>) =>
      Effect.flatMap(Clock.currentTimeNanos, (now) => {
        const counted = Effect.andThen(
          Metric.update(Metric.withAttributes(metrics.requests, about), 1),
          Metric.update(
            Metric.withAttributes(metrics.duration, about),
            Duration.nanos(now - started),
          ),
        );
        // A request that was given up did not fail.
        const failure = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();
        if (Option.isNone(failure)) return counted;
        const error = failure.value;
        const failed = {
          error: error._tag,
          ...("code" in error ? { "error.code": String(error.code) } : {}),
        };
        return counted.pipe(
          Effect.andThen(
            Metric.update(Metric.withAttributes(metrics.failures, { ...about, ...failed }), 1),
          ),
          Effect.andThen(Effect.annotateCurrentSpan(failed)),
        );
      });
    return Effect.flatMap(Clock.currentTimeNanos, (started) =>
      Effect.onExit(next(request), ended(started)),
    ).pipe(
      Effect.withSpan(
        request.method,
        { kind: "client", attributes: about },
        // where the span was made is here, whatever the request
        { captureStackTrace: false },
      ),
    );
  },
});
