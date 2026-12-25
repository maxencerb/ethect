/** Several reads as one: issued together, they leave together. */
import { Cause, type Context, Effect, Exit, Result } from "effect";
import type * as Internal from "../contract/internal/call.ts";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import { type Answer, collector } from "./batching/collect.ts";
import type { Error as ReadError, Raw, Reader as ReaderOf, View, ReadOptions } from "./Call.ts";
import { ofNode, type Sink } from "./cache/memory.ts";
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
  const answered: Answer = (requests) =>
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
    });
  // given up, a `Call.all` stops what it asked: a lookup can hold a server for long
  const wait = collector(answered, { stops: true });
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
      const reads = calls.map((call) => {
        const planned = plan(around, call, undefined, sink, fresh);
        return Effect.exit("memory" in planned ? run(planned, call) : planned);
      });
      const read = Effect.all(reads, { concurrency: "unbounded" }) as Effect.Effect<
        ReadonlyArray<Exit.Exit<unknown, unknown>>,
        never,
        Transport.Transport
      >;
      return Effect.flatMap(read, (exits) => {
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
      });
    }),
  );

/**
 * Reads several calls together: a tuple or a record of them. Each is a call that reads,
 * `Erc20(USDC).balanceOf(owner)`, raw bytes (`Call.raw`), or a state read (`Call.blockNumber`).
 * A value of a record may be a list of them, which gives a list, one level deep: a `Call.all`,
 * or an effect that is not a call, does not compile in it. Its options are those of a read, as a
 * second argument or piped (`Call.block(n)`); its key wins.
 *
 * What is kept is not asked: an answer from the memory of its function, or from the same read
 * already on its way, is taken as it is. The rest leaves together. With the reader that
 * batches, `Transport.layer`'s or `Call.batching`'s, it leaves with the other reads of the
 * wave, after the `window` when there is one, in one `eth_call` to Multicall3 `aggregate3` or,
 * past the limits of a multicall, in several pinned to one block: the calls asked are read at
 * one block. With `Call.direct`, each call asked is a request of its own, sent concurrently: at
 * a tag that moves, as `"latest"`, two of them can be read at two blocks. With a reader of your
 * own, as its `callMany` makes them, else as its `call` does. A block named, `Call.block(n)`,
 * gives one block with any reader.
 *
 * At a tag that moves, an answer taken from memory or from a read on its way can be of an
 * earlier block than the calls asked. A read of the state of the chain among the calls
 * (`Call.blockNumber` and the others) asks again every other call whose key has a block, so
 * that what it gives is the block of every answer; a call kept for `"Infinity"` is still taken
 * from memory. At a number or a hash, every answer is of that block.
 *
 * ```text
 * service   Call.Reader, Transport
 * RPC       none for the calls kept. With the reader that batches: eth_call to Multicall3
 *           aggregate3, shared with the wave. With Call.direct: an eth_call per call asked,
 *           or the plain method of a state read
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
  <
    const C extends Readonly<
      Record<string, View<any, any, any> | Raw | ReadonlyArray<View<any, any, any> | Raw>>
    >,
  >(
    calls: C,
    options?: ReadOptions,
  ): Effect.Effect<
    {
      // over each member of a union: a value may be a call or a list, as `user ? call : []` is
      readonly [K in keyof C]: C[K] extends infer V
        ? V extends ReadonlyArray<unknown>
          ? { readonly [I in keyof V]: V[I] extends View<infer A, any, any> ? A : Hex.Hex }
          : V extends View<infer A, any, any>
            ? A
            : Hex.Hex
        : never;
    },
    | {
        readonly [K in keyof C]: (C[K] extends ReadonlyArray<infer U> ? U : C[K]) extends infer V
          ? V extends View<any, infer E, infer F>
            ? E | F
            : never
          : never;
      }[keyof C]
    | ReadError,
    Transport.Transport | Reader
  >;
} = Effect.fnUntraced(function* (
  calls: Reads | Readonly<Record<string, Internal.Any | Reads>>,
  options?: ReadOptions & { readonly mode?: "result" },
): Effect.fn.Return<any, any, Transport.Transport | Reader> {
  const { mode, ...read } = options ?? {};
  // the values of a record, one level deep: a list among them is read with the rest
  const flat = Array.isArray(calls) ? calls : Object.values(calls).flat();
  const outcomes = yield* outcomesOf(flat, read);
  if (mode === "result") return outcomes;
  // in order: the first call that failed is the failure of the whole
  const values = yield* Effect.forEach(outcomes, Effect.fromResult);
  if (Array.isArray(calls)) return values;
  let index = 0;
  const next = () => values[index++];
  return Object.fromEntries(
    Object.entries(calls).map(([key, call]) => [
      key,
      Array.isArray(call) ? call.map(next) : next(),
    ]),
  );
});
