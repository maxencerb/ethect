/** Several reads as one: issued together, they leave together. */
import { Effect, Result } from "effect";
import { unwrap } from "../abi/codec/parameters.ts";
import type * as Internal from "../contract/internal/call.ts";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import { settled } from "./batching/outcome.ts";
import type { Error as ReadError, Raw, View, ReadOptions } from "./Call.ts";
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
const outcomesOf = Effect.fnUntraced(function* (calls: Reads, options: ReadOptions) {
  const reader = yield* Reader;
  const requests = yield* Effect.forEach(calls, (call) => Effect.result(requestOf(call, options)));
  const encoded = requests.flatMap((request) =>
    Result.isSuccess(request) ? [request.success] : [],
  );
  const answers = yield* (
    reader.callMany?.(encoded) ??
    Effect.forEach(encoded, (request) => settled(reader.call(request)), {
      concurrency: "unbounded",
    })
  );
  if (answers.length !== encoded.length) {
    // a reader of the program's own (`Call.reader`) broke its word: one answer per request
    return yield* Effect.die(
      new Error(`callMany answered ${answers.length} of ${encoded.length} requests`),
    );
  }
  let answered = 0;
  return calls.map((call, index) =>
    Result.flatMap(requests[index]!, () => readOf(call, answers[answered++]!)),
  );
});

/**
 * Reads several calls together: a tuple or a record of them. Each is a call that reads,
 * `Erc20(USDC).balanceOf(owner)`, raw bytes (`Call.raw`), or a state read (`Call.blockNumber`).
 * Its options are those of a read, as a second argument or piped (`Call.block(n)`); its key
 * wins.
 *
 * With the reader that batches, `Transport.layer`'s or `Call.batching`'s, the calls leave at
 * once, in one `eth_call` to Multicall3 `aggregate3` or, past the limits of a multicall, in
 * several pinned to one block: they are read at one block. With `Call.direct`, each is a request of its own, sent concurrently: at a tag that moves, as
 * `"latest"`, two of them can be read at two blocks. With a reader of your own, as its
 * `callMany` makes them, else as its `call` does. A block named, `Call.block(n)`, gives one
 * block with any reader.
 *
 * ```text
 * service   Call.Reader, Transport
 * RPC       with the reader that batches: eth_call to Multicall3 aggregate3. With
 *           Call.direct: an eth_call per call, or the plain method of a state read
 * ```
 *
 * Its types are written with public names alone, no helper of `src/internal/`:
 * a program that exports what this gives has to be able to name it.
 */
export const all: {
  /** `mode: "result"`: each call has its own outcome, and one that reverts fails nothing. */
  <const C extends ReadonlyArray<View<any, any, any> | Raw>>(
    calls: C,
    options: ReadOptions & { readonly mode: "result" },
  ): Effect.Effect<
    {
      readonly [I in keyof C]: C[I] extends View<infer A, infer E, infer F>
        ? Result.Result<A, E | F | Revert.Revert | AbiError>
        : Result.Result<Hex.Hex, Revert.Revert | AbiError>;
    },
    Transport.Error,
    Transport.Transport | Reader
  >;
  <const C extends ReadonlyArray<View<any, any, any> | Raw>>(
    calls: C,
    options?: ReadOptions,
  ): Effect.Effect<
    { readonly [I in keyof C]: C[I] extends View<infer A, any, any> ? A : Hex.Hex },
    | { readonly [I in keyof C]: C[I] extends View<any, infer E, infer F> ? E | F : never }[number]
    | ReadError,
    Transport.Transport | Reader
  >;
  <const C extends Readonly<Record<string, View<any, any, any> | Raw>>>(
    calls: C,
    options?: ReadOptions,
  ): Effect.Effect<
    { readonly [K in keyof C]: C[K] extends View<infer A, any, any> ? A : Hex.Hex },
    | { readonly [K in keyof C]: C[K] extends View<any, infer E, infer F> ? E | F : never }[keyof C]
    | ReadError,
    Transport.Transport | Reader
  >;
} = Effect.fnUntraced(function* (
  calls: Reads | Readonly<Record<string, Internal.Any>>,
  options?: ReadOptions & { readonly mode?: "result" },
): Effect.fn.Return<any, any, Transport.Transport | Reader> {
  const { mode, ...read } = options ?? {};
  const outcomes = yield* outcomesOf(Object.values(calls), read);
  if (mode === "result") return outcomes;
  // in order: the first call that failed is the failure of the whole
  const values = yield* Effect.forEach(outcomes, Effect.fromResult);
  if (Array.isArray(calls)) return values;
  return Object.fromEntries(Object.keys(calls).map((key, index) => [key, values[index]]));
});
