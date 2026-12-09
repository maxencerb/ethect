/**
 * Spans and metrics for the requests of a transport: `Transport.measured`, a wrap a program
 * asks for. A program that does not name it ships none of it, and one that does ships nothing
 * of streams: what a transport pushes is measured by `Transport.measuredSubscriptions`.
 *
 * ```text
 * a request   a span named `transport <method>`, and `requests` and `duration` when it ends,
 *             with how it ended: `ok`, `failure` or `interrupted`
 * a failure   `failures`, and `error` on the span
 * ```
 *
 * What is written of a request is its method, the id of its chain and the name of its
 * transport. Never the URL, which can hold a key, and never the params.
 */
import { Cause, Clock, Duration, Effect, Exit, Metric, Option } from "effect";
import { duration, failures, requests } from "./metrics.ts";
import type { Wrap } from "./Transport.ts";
import { wrap } from "./wrap.ts";

/**
 * Spans and metrics, as a wrap: `base.pipe(Transport.http(url), Transport.measured)`.
 *
 * Each request is a span named `transport <method>`, as `transport eth_call`, with the
 * attributes `rpc.method`, `chain.id` and `transport`, and `error` when it fails. It is inside
 * the span each method already opens, which is named by the method alone.
 *
 * When a request ends, `requests` and `duration` of `Transport.metrics` are updated, with the
 * same attributes and `outcome`: `ok`, `failure`, or `interrupted` for a request that was
 * given up. One that failed is in `failures` too, with `error`.
 *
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
        const counted = (outcome: "ok" | "failure" | "interrupted") =>
          Effect.andThen(
            Metric.update(Metric.withAttributes(requests, { ...about, outcome }), 1),
            Metric.update(
              Metric.withAttributes(duration, { ...about, outcome }),
              Duration.nanos(now - started),
            ),
          );
        if (Exit.isSuccess(exit)) return counted("ok");
        // A request that was given up did not fail.
        if (Cause.hasInterruptsOnly(exit.cause)) return counted("interrupted");
        const failed = Option.match(Cause.findErrorOption(exit.cause), {
          // a transport that died, where it should have failed
          onNone: (): Record<string, string> => ({ error: "Defect" }),
          onSome: (error): Record<string, string> => ({
            error: error._tag,
            ...("code" in error ? { "error.code": String(error.code) } : {}),
          }),
        });
        return counted("failure").pipe(
          Effect.andThen(
            Metric.update(Metric.withAttributes(failures, { ...about, ...failed }), 1),
          ),
          Effect.andThen(Effect.annotateCurrentSpan(failed)),
        );
      });
    return Effect.flatMap(Clock.currentTimeNanos, (started) =>
      Effect.onExit(next(request), ended(started)),
    ).pipe(
      Effect.withSpan(
        // the span of the method is named by the method alone: this one says whose it is
        `transport ${request.method}`,
        { kind: "client", attributes: about },
        // where the span was made is here, whatever the request
        { captureStackTrace: false },
      ),
    );
  },
});
