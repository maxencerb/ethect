/** Several reads as one: issued together, they leave together. */
import { Effect, Result } from "effect";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import { settled } from "./batching/outcome.ts";
import type { Call, Error, ReadOptions, View } from "./Call.ts";
import { failureOf, requestOf, resultOf } from "./read.ts";
import { Reader } from "./Reader.ts";

type Views = ReadonlyArray<View<any, any>>;

/** What a call gave, from what its request was answered with: its result, or the error it reverted with. */
const readOf = (call: View<any, any>, answer: Result.Result<Hex.Hex, Revert.Unknown>) =>
  Result.isSuccess(answer)
    ? resultOf(call, answer.success)
    : Result.fail(failureOf(call, answer.failure.data));

/**
 * The outcome of each call, in order. The calls that encode are given to the
 * reader at once: one that batches sends them without waiting for others, and
 * one that does not gets them concurrently. Only a failure of the node fails
 * the whole.
 */
const outcomesOf = (calls: Views, options: ReadOptions) =>
  Effect.gen(function* () {
    const reader = yield* Reader;
    const requests = yield* Effect.forEach(calls, (call) =>
      Effect.result(requestOf(call, options)),
    );
    const encoded = requests.flatMap((request) =>
      Result.isSuccess(request) ? [request.success] : [],
    );
    const answers = yield* (
      reader.callMany?.(encoded) ??
      Effect.forEach(encoded, (request) => settled(reader.call(request)), {
        concurrency: "unbounded",
      })
    );
    let answered = 0;
    return calls.map((call, index) =>
      Result.flatMap(requests[index]!, () => readOf(call, answers[answered++]!)),
    );
  });

/**
 * Reads several calls together, at one block: a tuple or a record of them.
 *
 * Its types are written with public names alone, no helper of `src/internal/`:
 * a program that exports what this gives has to be able to name it.
 */
export const all: {
  /** `mode: "result"`: each call has its own outcome, and one that reverts fails nothing. */
  <const C extends ReadonlyArray<View<any, any>>>(
    calls: C,
    options: ReadOptions & { readonly mode: "result" },
  ): Effect.Effect<
    {
      readonly [I in keyof C]: C[I] extends View<infer A, infer E>
        ? Result.Result<A, E | Revert.Revert | AbiError>
        : never;
    },
    Transport.Error,
    Transport.Transport
  >;
  <const C extends ReadonlyArray<View<any, any>>>(
    calls: C,
    options?: ReadOptions,
  ): Effect.Effect<
    { readonly [I in keyof C]: C[I] extends Call<infer A, any> ? A : never },
    (C extends ReadonlyArray<Call<any, infer E>> ? E : never) | Error,
    Transport.Transport
  >;
  <const C extends Readonly<Record<string, View<any, any>>>>(
    calls: C,
    options?: ReadOptions,
  ): Effect.Effect<
    { readonly [K in keyof C]: C[K] extends View<infer A, any> ? A : never },
    (C[keyof C] extends View<any, infer E> ? E : never) | Error,
    Transport.Transport
  >;
} = (
  calls: Views | Readonly<Record<string, View<any, any>>>,
  options?: ReadOptions & { readonly mode?: "result" },
): Effect.Effect<any, any, Transport.Transport> =>
  Effect.gen(function* () {
    const { mode, ...read } = options ?? {};
    const outcomes = yield* outcomesOf(Object.values(calls), read);
    if (mode === "result") return outcomes;
    // in order: the first call that failed is the failure of the whole
    const values = yield* Effect.forEach(outcomes, Effect.fromResult);
    if (Array.isArray(calls)) return values;
    return Object.fromEntries(Object.keys(calls).map((key, index) => [key, values[index]]));
  });
