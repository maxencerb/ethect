import { inspect } from "node:util";
import { assert } from "@effect/vitest";
import { Cause, Effect, Logger, Tracer } from "effect";

/**
 * What must never be written, in the tests of a secret. A test puts it wherever the secret
 * goes, makes everything fail, and looks for it in all that came out.
 */
export const marker = "s3cr3t-m4rk3r";

/** A failure, written in every way a program writes one. */
export const written = (error: unknown) =>
  [
    (error as { readonly message: string }).message,
    String(error),
    JSON.stringify(error, (_, value) => (typeof value === "bigint" ? `${value}` : value)),
    Cause.pretty(Cause.fail(error)),
    // everything the error holds, however deep and whether or not it is enumerable
    inspect(error, { depth: Infinity, showHidden: true }),
  ].join("\n");

/** Runs an effect, and gives what it gave with all that was logged and every span it recorded. */
export const recorded = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const logs: Array<string> = [];
    const spans: Array<Tracer.Span> = [];
    const native = yield* Tracer.Tracer;
    const tracer = Tracer.make({
      span: (options) => {
        const span = native.span(options);
        spans.push(span);
        return span;
      },
    });
    const capture = (format: Logger.Logger<unknown, string>) =>
      Logger.map(format, (line) => void logs.push(line));
    const value = yield* effect.pipe(
      Effect.provide(Logger.layer([capture(Logger.formatJson), capture(Logger.formatLogFmt)])),
      Effect.provideService(Tracer.Tracer, tracer),
    );
    return {
      value,
      logs: logs.join("\n"),
      spans: spans.map((span) => inspect(span, { depth: Infinity, showHidden: true })).join("\n"),
    };
  });

/**
 * Runs an effect that fails, as an application that logs its failures and traces its calls
 * does. Gives the failure with all that was logged and every span that was recorded.
 */
export const observed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapCause((cause) => Effect.logError("The call failed", cause)),
    Effect.tapError((error) => Effect.logError(error)),
    Effect.flip,
    recorded,
    Effect.map(({ value: error, logs, spans }) => ({
      error,
      written: written(error),
      logs,
      spans,
    })),
  );

/** Nothing that was written, logged or recorded holds the marker. */
export const assertSealed = (seen: {
  readonly written: string;
  readonly logs: string;
  readonly spans: string;
}) => {
  assert.notInclude(seen.written, marker);
  assert.notInclude(seen.logs, marker);
  assert.notInclude(seen.spans, marker);
  // and the test did look: the failure was logged
  assert.include(seen.logs, "The call failed");
};
