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
 * transport. Never the URL, which can hold a key, and never the params: they are there only when
 * the node repeats them in its error, which is the failure of the span.
 */
import { Cause, Clock, Duration, Effect, Exit, Metric, Option } from "effect";
import { duration, failures, requests } from "./metrics.ts";
import type { Wrap } from "./Transport.ts";
import { wrap } from "./wrap.ts";

type Outcome = "ok" | "failure" | "interrupted";

/**
 * The codes of a node's errors that a method counts apart. A series is kept for as long as the
 * program lives, and a node says any number: the codes past these are counted together.
 */
const CODES = 64;

/**
 * What a request of one method is measured with: its attributes, and `requests` and `duration`
 * with them for each way it can end. A metric keeps the key of its attributes once it is made:
 * made once for each method of a transport, the key is not made again for each request.
 */
const seriesOf = (about: Readonly<Record<string, string>>) => {
  const ending = (outcome: Outcome) => ({
    requests: Metric.withAttributes(requests, { ...about, outcome }),
    duration: Metric.withAttributes(duration, { ...about, outcome }),
  });
  return {
    about,
    ok: ending("ok"),
    failure: ending("failure"),
    interrupted: ending("interrupted"),
    codes: new Set<string>(),
  };
};

/**
 * Wrap: spans and metrics, `base.pipe(Transport.http(url), Transport.measured)`.
 *
 * Each request is a span named `transport <method>`, as `transport eth_call`, with the
 * attributes `rpc.method`, `chain.id` and `transport`, and `error` when it fails. It is inside
 * the span each method already opens, which is named by the method alone.
 *
 * When a request ends, `requests` and `duration` of `Transport.metrics` are updated, with the
 * same attributes and `outcome`: `ok`, `failure`, or `interrupted` for a request that was
 * given up. One that failed is in `failures` too, with `error`.
 *
 * `yield* Metric.snapshot` reads what was counted, with no exporter: each entry has the `id` of a
 * metric, as `ethect_transport_requests`, its `attributes` and its `state`.
 *
 * `transport` is the name of where the request goes, the host of a URL, or `<redacted:RPC_URL>` for a
 * secret one that this variable says. Neither the URL nor the params are written: only what a node
 * repeats of the params in its error is in the failure of the span.
 *
 * Around one member of a `Transport.fallback` it measures that node: a request that fell
 * back shows once for each member asked. Around the fallback it measures each request of
 * the program once.
 */
export const measured: Wrap = wrap({
  // The series of each method the transport was asked, by method: the chain and the transport
  // are the same for all its requests.
  init: () => Effect.sync(() => new Map<string, ReturnType<typeof seriesOf>>()),
  request: (request, next, { chain, transport, model: known }) => {
    let series = known.get(request.method);
    if (series === undefined) {
      series = seriesOf({ "rpc.method": request.method, "chain.id": String(chain.id), transport });
      known.set(request.method, series);
    }
    const { about, codes } = series;
    const ended = (started: bigint) => (exit: Exit.Exit<unknown, { readonly _tag: string }>) =>
      Effect.flatMap(Clock.monotonicTimeNanos, (now) => {
        const counted = (outcome: Outcome) =>
          Effect.andThen(
            Metric.update(series[outcome].requests, 1),
            Metric.update(series[outcome].duration, Duration.nanos(now - started)),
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
        const code = failed["error.code"];
        if (code !== undefined && codes.size < CODES) codes.add(code);
        const other = code === undefined || codes.has(code) ? {} : { "error.code": "other" };
        return counted("failure").pipe(
          Effect.andThen(
            Metric.update(Metric.withAttributes(failures, { ...about, ...failed, ...other }), 1),
          ),
          Effect.andThen(Effect.annotateCurrentSpan(failed)),
        );
      });
    return Effect.suspend(() => {
      // Kept beside the span, which holds what it ends with: a node may repeat its URL in an answer.
      let answer: unknown;
      return Effect.flatMap(Clock.monotonicTimeNanos, (started) =>
        Effect.onExit(next(request), ended(started)),
      ).pipe(
        Effect.map((given) => {
          answer = given;
        }),
        Effect.withSpan(
          // the span of the method is named by the method alone: this one says whose it is
          `transport ${request.method}`,
          { kind: "client", attributes: about },
          // where the span was made is here, whatever the request
          { captureStackTrace: false },
        ),
        Effect.map(() => answer),
      );
    });
  },
});
