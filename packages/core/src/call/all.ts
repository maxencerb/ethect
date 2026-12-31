/** Several reads as one: issued together, they leave together. */
import { Cause, type Context, Effect, Exit, Result } from "effect";
import { TypeId } from "../contract/internal/function.ts";
import type * as Internal from "../contract/internal/call.ts";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import { type Answer, collector } from "./batching/collect.ts";
import type { Error as ReadError, Raw, Reader as ReaderOf, View, ReadOptions } from "./Call.ts";
import { ofNode, type Sink } from "./cache/memory.ts";
import { moving } from "../internal/chain.ts";
import { hereNow } from "../internal/onChain.ts";
import { Staying } from "../transport/staying.ts";
import { aroundOf, canBatch, moves, plan, run } from "./read.ts";
import { batching, Reader } from "./Reader.ts";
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
  const wait = collector(answered);
  return (request) =>
    Effect.withFiber((fiber) =>
      wait(request, fiber.context as Context.Context<Transport.Transport>),
    );
};

/** Share the chain of the first request. When every call is kept, the wallet hears nothing. */
const onOneChain = (sink: Sink): Sink => {
  const chain = Effect.runSync(Effect.cached(hereNow));
  return (request) =>
    Effect.flatMap(chain, (at) => Effect.provideService(sink(request), Staying, at));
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
      const said = aroundOf(fiber);
      // what was piped and what was given, merged once for every call
      const around = { ...said, options: merge(said.options, options) };
      // A wallet can move between requests. A batch that has to split checks the chain
      // itself. Where calls can leave separately, hold the chain here for them all.
      const separate =
        calls.length > 1 &&
        moving(around.transport) &&
        (!(batching in reader) ||
          !canBatch(around.options) ||
          calls.some(
            ({ to, data }) => to === undefined || (typeof data === "object" && data.fn[TypeId].ask),
          ));
      const sink = separate ? onOneChain(sinkOf(reader)) : sinkOf(reader);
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
 * What `Call.all` takes: a list or a record of calls that read, nested as you like. `undefined` in
 * the place of a call asks nothing, and is given back.
 */
export type Calls =
  | ReadonlyArray<View<any, any, any> | Raw | Calls | undefined>
  | { readonly [key: string]: View<any, any, any> | Raw | Calls | undefined };

// The first line of each type is for `Calls` itself, whose shape has no end: it is told from `{}`,
// which `Calls` fits as well, by a number, which fits `{}` alone.

/**
 * What `Call.all` gives for `C`: the same shape, with the answer of each call in its place. Where
 * nothing is known of `C` but that it is `Calls`, `unknown`.
 */
export type Answers<C> = [Calls, [number] extends [C] ? 1 : 0] extends [C, 0]
  ? unknown
  : C extends View<infer A, any, any>
    ? A
    : C extends Raw
      ? Hex.Hex
      : C extends undefined
        ? undefined
        : { readonly [K in keyof C]: Answers<C[K]> };

/** What `Call.all` gives for `C` in `mode: "result"`: each call has a `Result` in its place. */
export type Outcomes<C> = [Calls, [number] extends [C] ? 1 : 0] extends [C, 0]
  ? unknown
  : C extends View<infer A, infer E, infer F>
    ? Result.Result<A, E | F | Revert.Revert | AbiError>
    : C extends Raw
      ? Result.Result<Hex.Hex, Revert.Revert | AbiError>
      : C extends undefined
        ? undefined
        : { readonly [K in keyof C]: Outcomes<C[K]> };

/** The errors the calls of `C` declare, at any depth: what `Call.all` fails with, beside `Call.Error`. */
export type Failures<C> = [Calls, [number] extends [C] ? 1 : 0] extends [C, 0]
  ? unknown
  : C extends View<any, infer E, infer F>
    ? E | F
    : C extends Raw | undefined
      ? never
      : C extends ReadonlyArray<infer U>
        ? Failures<U>
        : { [K in keyof C]: Failures<C[K]> }[keyof C];

/** An entry with the answer of each of its calls in its place, `given` being those of all calls. */
type Filled = (given: ReadonlyArray<unknown>) => unknown;

/** Whether `entry` is an object of plain keys: no instance of a class, no effect, no `Map`. */
const isRecord = (entry: object): entry is Readonly<Record<string, unknown>> => {
  const prototype: unknown = Object.getPrototypeOf(entry);
  // the one of another realm, an iframe's, is another object: it is known by having none itself
  return prototype === null || Object.getPrototypeOf(prototype) === null;
};

/**
 * Puts the calls of `entry` in `flat`, in order, and keeps its shape as it is now: the program may
 * change its list while the node answers. What is no call, no list and no record gives where it
 * was met, as `[0].symbol`.
 */
const gather = (entry: unknown, flat: Array<Internal.Any>): Filled | string => {
  // a call the program does not ask, as `user && token.balanceOf(user)` is when there is no user
  if (entry === undefined) return () => undefined;
  if (typeof entry !== "object" || entry === null) return "";
  const { to, data }: Internal.Any = entry;
  // raw bytes are `{ to, data }`, as a record of two calls may be: a call has a string there, an
  // address or bytes, and a record has none
  if (typeof to === "string" || typeof data === "string") {
    const place = flat.push(entry) - 1;
    return (given) => given[place];
  }
  if (Array.isArray(entry)) {
    const filled: Array<Filled> = [];
    for (const [index, inner] of entry.entries()) {
      const one = gather(inner, flat);
      if (typeof one === "string") return `[${index}]${one}`;
      filled.push(one);
    }
    return (given) => filled.map((fill) => fill(given));
  }
  if (!isRecord(entry)) return "";
  const filled: Array<readonly [string, Filled]> = [];
  for (const [key, inner] of Object.entries(entry)) {
    const one = gather(inner, flat);
    if (typeof one === "string") return `.${key}${one}`;
    filled.push([key, one]);
  }
  return (given) => Object.fromEntries(filled.map(([key, fill]) => [key, fill(given)]));
};

/** What others call an option of a read, and the one to give. */
type Others = {
  readonly blockNumber: "`block`";
  readonly blockTag: "`block`";
  readonly blockHash: "`block`";
  readonly account: "`from`";
  readonly gasLimit: "`gas`";
  readonly blockOverrides: "`blockOverride`";
  readonly allowFailure: "`mode`";
};

/**
 * What the compiler says of a key that is no option: the type of such a key is a sentence. It is
 * `never` for a value of type `any`, which fits a sentence too.
 */
type Unknown<O, Known> = {
  readonly [K in Exclude<keyof O, Known>]: unknown extends O[K]
    ? never
    : K extends keyof Others
      ? `\`${K}\` is no option of Call.all: give ${Others[K]}`
      : `\`${K & string}\` is no option of Call.all`;
};

/**
 * Reads several calls together: lists and records of them, nested as you like. The answer has the
 * shape of the question. Each call is one that reads, `Erc20(USDC).balanceOf(owner)`, raw bytes
 * (`Call.raw`), or a state read (`Call.blockNumber`). `undefined` in the place of a call asks
 * nothing and is given back: `user && token.balanceOf(user)`. A `Call.all`, or an effect that is
 * not a call, does not compile in it. Its options are those of a read, as a second argument or
 * piped (`Call.block(n)`); its key wins. A key it does not know does not compile, in options kept
 * in a variable too, and the message names the one to give.
 *
 * What is kept is not asked: an answer from the memory of its function, or from the same read
 * already on its way, is taken as it is. The rest leaves together. With the reader that
 * batches, `Transport.layer`'s or `Call.batching`'s, it leaves with the other reads of the
 * wave, after the `window` when there is one, in one `eth_call` to Multicall3 `aggregate3` or,
 * past the limits of a multicall, in several pinned to one block. A `Fn.firstOf` in turn can
 * ask again after that batch, at a later block when the tag moves.
 *
 * With `from`, `gas`, an override, `batch: false` or `Call.direct`, the calls leave separately,
 * sent concurrently. At a tag that moves, as `"latest"`, two of them can read two blocks.
 * A creation has no address to aggregate and leaves alone too.
 *
 * A reader of your own sends them as its `callMany` says, else as its `call` does. A block
 * named, `Call.block(n)`, gives one block with any reader.
 *
 * A wallet given for no chain can move between requests. For several calls that can leave
 * separately, it is asked `eth_chainId` first and beside each request. A move it reports fails
 * the group with `WrongChain`. This includes a reader of your own, `Fn.firstOf` and `Fn.optional`.
 *
 * At a tag that moves, an answer taken from memory or from a read on its way can be of an
 * earlier block than the calls asked. A read of the state of the chain among the calls
 * (`Call.blockNumber` and the others) asks again every other call whose key has a block, so
 * that what it gives is the block of every answer in its batch. At a number or a hash, every
 * answer is of that block. A call kept for `"Infinity"` has no block in its key: it is taken from
 * memory in both cases.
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
export const all: <
  const C extends Calls,
  M extends "result" | undefined = undefined,
  O extends ReadOptions & { readonly mode?: M } & Unknown<O, keyof ReadOptions | "mode"> =
    ReadOptions,
>(
  calls: C,
  options?: O & {
    /** Gives each call its own outcome: one that reverts fails nothing. */
    readonly mode?: M;
  },
) => Effect.Effect<
  // the shape is said here and not by `Answers<C>`: over any list, a function knows it is a list
  M extends "result"
    ? { readonly [K in keyof C]: Outcomes<C[K]> }
    : { readonly [K in keyof C]: Answers<C[K]> },
  M extends "result" ? Transport.Error : Failures<C> | ReadError,
  Transport.Transport | Reader
> = (
  calls: unknown,
  options?: ReadOptions & { readonly mode?: "result" | undefined },
): Effect.Effect<any, any, Transport.Transport | Reader> => {
  const { mode, ...read } = options ?? {};
  const flat: Array<Internal.Any> = [];
  const filled = calls === undefined ? "" : gather(calls, flat);
  // the types refuse it: a program that silenced them is told what it gave, before anyone is asked
  if (typeof filled === "string") {
    return Effect.die(
      new Error(
        `Call.all takes calls that read, and lists and records of them: calls${filled} is none of these. Run another effect beside it, with Effect.all`,
      ),
    );
  }
  const outcomes = outcomesOf(flat, read);
  return mode === "result"
    ? Effect.map(outcomes, filled)
    : // in order: the first call that failed is the failure of the whole
      Effect.flatMap(outcomes, (all) => Effect.map(Effect.fromResult(Result.all(all)), filled));
};
