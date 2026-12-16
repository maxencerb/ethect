/** Several reads as one: issued together, they leave together. */
import { Cause, type Context, Effect, Exit, Result } from "effect";
import type * as Internal from "../contract/internal/call.ts";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import { collector } from "./batching/collect.ts";
import type { Error as ReadError, Raw, Reader as ReaderOf, View, ReadOptions } from "./Call.ts";
import { ofNode, Pending, type Pendings, type Sink } from "./cache/memory.ts";
import { aroundOf, moves, plan, run } from "./read.ts";
import { Reader } from "./Reader.ts";
import { merge } from "../internal/merge.ts";

type Reads = ReadonlyArray<Internal.Any>;

/**
 * How the requests of one `Call.all` leave: together through `callMany` when the reader has
 * one, else each through `call`, which the batching reader groups with the reads of its wave.
 */
const sinkOf = (reader: ReaderOf): Sink => {
  const many = reader.callMany;
  if (many === undefined) return reader.call;
  const wait = collector((requests) =>
    Effect.map(Effect.exit(many(requests)), (exit) => {
      if (Exit.isFailure(exit))
        return requests.map(() => exit as Exit.Exit<never, Transport.Error>);
      const answers = exit.value;
      if (answers.length !== requests.length) {
        // a reader of the program's own (`Call.reader`) broke its word: one answer per request
        const broken = Exit.die(
          new Error(`callMany answered ${answers.length} of ${requests.length}`),
        );
        return requests.map(() => broken);
      }
      return answers.map((answer) =>
        Result.isSuccess(answer) ? Exit.succeed(answer.success) : Exit.fail(answer.failure),
      );
    }),
  );
  return (request) =>
    Effect.withFiber((fiber) =>
      wait(request, fiber.context as Context.Context<Transport.Transport>),
    );
};

/** Whether a call reads the state of the chain itself, as `Call.blockNumber` does. */
const ofState = (call: Internal.Any) => "state" in call;

/**
 * The outcome of each call, in order. Each is read through the memory of its function, and
 * the requests of those not kept leave together. Only a failure of the node fails the whole.
 */
const outcomesOf = (
  calls: Reads,
  options: ReadOptions,
): Effect.Effect<
  ReadonlyArray<Result.Result<unknown, unknown>>,
  Transport.Error,
  Transport.Transport | Reader
> =>
  Effect.flatMap(Reader, (reader) =>
    Effect.withFiber((fiber) => {
      const sink = sinkOf(reader);
      const said = aroundOf(fiber);
      // what was piped and what was given, merged once for every call
      const around = { ...said, options: merge(said.options, options) };
      // the state of the chain rides in the call: at a tag that moves, what has a block is asked
      const block = around.options.block ?? "latest";
      const fresh = moves(block) && calls.some(ofState) ? "atBlock" : undefined;
      // the reads a lookup serves, given once around all of them
      const pendings: Pendings = new Map();
      const reads = calls.map((call) => {
        const planned = plan(around, call, undefined, sink, fresh);
        if (planned._tag === "Past") return Effect.exit(planned.read);
        let mine = pendings.get(planned.memory.cache);
        if (mine === undefined) {
          mine = new Map();
          pendings.set(planned.memory.cache, mine);
        }
        mine.set(planned.key, planned.pending);
        return Effect.exit(run(planned));
      });
      const read = Effect.all(reads, { concurrency: "unbounded" }) as Effect.Effect<
        ReadonlyArray<Exit.Exit<unknown, unknown>>,
        never,
        Transport.Transport
      >;
      return Effect.flatMap(
        pendings.size === 0 ? read : Effect.provideService(read, Pending, pendings),
        (exits) => {
          const failed = exits.find(ofNode);
          if (failed !== undefined) return failed as Exit.Exit<never, Transport.Error>;
          // what is left failed for the call alone: it has an error
          return Effect.succeed(
            exits.map((exit) =>
              Exit.isSuccess(exit)
                ? Result.succeed(exit.value)
                : Result.fail(
                    (exit.cause.reasons.find(Cause.isFailReason) as Cause.Fail<unknown>).error,
                  ),
            ),
          );
        },
      );
    }),
  );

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
