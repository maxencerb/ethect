/** Several reads as one: issued together, they leave together. */
import { Effect, Result } from "effect";
import { unwrap } from "../abi/codec/parameters.ts";
import type * as Internal from "../contract/internal/call.ts";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import { settled } from "./batching/outcome.ts";
import type { Error, Raw, Read, ReadOptions } from "./Call.ts";
import { failureOf, requestOf, resultOf } from "./read.ts";
import { Reader } from "./Reader.ts";

type Reads = ReadonlyArray<Internal.Any>;

/** What a call gave, from what its request was answered with: its result, or the error it reverted with. */
const readOf = (
  call: Internal.Any,
  answer: Result.Result<Hex.Hex, Revert.Unknown>,
): Result.Result<unknown, unknown> =>
  Result.isSuccess(answer)
    ? Result.mapError(resultOf(call, answer.success), unwrap)
    : Result.fail(failureOf(call, answer.failure.data));

/**
 * The outcome of each call, in order. The calls that encode are given to the
 * reader at once: one that batches sends them without waiting for others, and
 * one that does not gets them concurrently. Only a failure of the node fails
 * the whole.
 */
const outcomesOf = (calls: Reads, options: ReadOptions) =>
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
 * Reads several calls together, at one block, in one `eth_call`: a tuple or a record of them.
 * Each is a call that reads, `{ to, data: Erc20.balanceOf(owner) }`, raw bytes, or a state read
 * (`Call.blockNumber`).
 *
 * Its types are written with public names alone, no helper of `src/internal/`:
 * a program that exports what this gives has to be able to name it.
 */
export const all: {
  /** `mode: "result"`: each call has its own outcome, and one that reverts fails nothing. */
  <const C extends ReadonlyArray<Read<any, any, any> | Raw>>(
    calls: C,
    options: ReadOptions & { readonly mode: "result" },
  ): Effect.Effect<
    {
      readonly [I in keyof C]: C[I] extends Read<infer A, infer E, infer F>
        ? Result.Result<A, E | F | Revert.Revert | AbiError>
        : Result.Result<Hex.Hex, Revert.Revert | AbiError>;
    },
    Transport.Error,
    Transport.Transport
  >;
  <const C extends ReadonlyArray<Read<any, any, any> | Raw>>(
    calls: C,
    options?: ReadOptions,
  ): Effect.Effect<
    { readonly [I in keyof C]: C[I] extends Read<infer A, any, any> ? A : Hex.Hex },
    | { readonly [I in keyof C]: C[I] extends Read<any, infer E, infer F> ? E | F : never }[number]
    | Error,
    Transport.Transport
  >;
  <const C extends Readonly<Record<string, Read<any, any, any> | Raw>>>(
    calls: C,
    options?: ReadOptions,
  ): Effect.Effect<
    { readonly [K in keyof C]: C[K] extends Read<infer A, any, any> ? A : Hex.Hex },
    | { readonly [K in keyof C]: C[K] extends Read<any, infer E, infer F> ? E | F : never }[keyof C]
    | Error,
    Transport.Transport
  >;
} = (
  calls: Reads | Readonly<Record<string, Internal.Any>>,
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
