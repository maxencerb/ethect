/**
 * One read: a call encoded, asked of a reader, and its answer decoded. The same for every
 * reader: `Call.batching`, `Call.direct` and `Call.reader` are given it (`complete.ts`).
 */
import { Cache, Context, Effect, Equal, type Fiber, Predicate, Result } from "effect";
import { type Failed, unwrap } from "../abi/codec/parameters.ts";
import * as Internal from "../contract/internal/call.ts";
import { about, read as revertOf } from "../contract/internal/error.ts";
import type * as Fn from "../contract/Fn.ts";
import type * as Revert from "../contract/Revert.ts";
import { asked, functionOf, TypeId } from "../contract/internal/function.ts";
import * as Transport from "../transport/service.ts";
import type { Reader, ReadOptions, Request } from "./Call.ts";
import { moving } from "../internal/chain.ts";
import { merge } from "../internal/merge.ts";
import { Caching, type Configuration, type Note } from "./cache/configuration.ts";
import {
  type Asker,
  askerOf,
  cached,
  isOfNode,
  isSettled,
  keyOf,
  memoryOf,
  Pending,
  type Sink,
  under,
} from "./cache/memory.ts";

export { resultOf } from "../contract/internal/call.ts";

/** The options piped around reads, and what `Call.recorded` is told of them: in no public type. */
export interface Piped extends ReadOptions {
  readonly note?: Note | undefined;
}

const none: Piped = {};

/**
 * How the reads inside an effect are made, as the piped options said it around them:
 * `Call.block`, `Call.from`, `Call.gas`, `Call.stateOverride`, `Call.blockOverride`,
 * `Call.unbatched`. What a verb is given as its argument wins.
 */
export const Options: Context.Reference<Piped> = Context.Reference<Piped>(
  "@ethect/core/Call/Options",
  { defaultValue: () => none },
);

/**
 * A read the library makes for itself, as ENS does: told nothing by the options piped around
 * it. It is at the latest block, free to join a batch, unless its own options say otherwise.
 */
export const unpiped = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Options, none);

/**
 * A call that reads the state of the chain itself, as `Call.blockNumber`
 * does, says which: a reader may have a plain method for it.
 */
export interface OfState {
  readonly state: NonNullable<Request["state"]>;
}

const isOfState = (call: object): call is OfState => "state" in call;

/**
 * The request of a read: the call encoded, at the block the options say, else the latest.
 * What was piped around the read is merged with what its verb was given, which wins; a key
 * given as `undefined` is not set, and what was piped holds. A
 * sender, a gas limit or an override keeps it out of a batch, since a batch is one call from
 * one sender.
 */
export const requestOf: (
  call: Internal.Any,
  options?: ReadOptions,
) => Effect.Effect<Request, unknown> = (call, given) =>
  Effect.withFiber((fiber) => {
    const said = fiber.getRef(Options);
    // an `AbiError`, or the error of a type of your own: what the read's type says it fails with
    return fromCall(requestFrom(call, given === undefined ? said : merge(said, given)), call);
  });

/** Whether `gas` or an override changes a read: it is sent alone, and past the cache. */
const changed = (options: ReadOptions) =>
  options.gas !== undefined ||
  options.stateOverride !== undefined ||
  options.blockOverride !== undefined;

/** The request of a call, under options already merged. */
const requestFrom = (call: Internal.Any, options: ReadOptions) =>
  Result.map(Internal.encode(call), ({ to, data }): Request => {
    const { from, gas, stateOverride, blockOverride } = options;
    const alone = changed(options);
    // what the function says one call takes: a weight the batching reader counts, never sent.
    // Raw bytes have no function: the `fn` of a string is nothing. Every read has its data: a
    // `Call.all` given to a `Call.all`, which the types refuse, has none and dies here, before
    // anything is asked
    const weight = (call.data as Fn.Data<unknown>).fn?.[TypeId].rules.gas;
    return {
      ...(weight !== undefined && { weight }),
      to,
      data,
      block: options.block ?? "latest",
      ...(from !== undefined && { from }),
      ...(alone &&
        (Object.fromEntries(
          Object.entries({ gas, stateOverride, blockOverride }).filter(
            ([, option]) => option !== undefined,
          ),
        ) as Pick<Request, "gas" | "stateOverride" | "blockOverride">)),
      // a batch is one call from one sender
      batch: (options.batch ?? true) && from === undefined && !alone,
      ...(isOfState(call) ? { state: call.state } : {}),
    };
  });

/**
 * A call as a failure of it is told: of the function that failed, one of `Fn.firstOf`'s among them.
 */
const failing = (call: Internal.Any, failure: object): Internal.Any => {
  const fn = functionOf(failure);
  return fn === undefined || typeof call.data !== "object"
    ? call
    : { to: call.to, data: { ...call.data, fn } };
};

/**
 * What a call that reverted fails with: an error its function declares, or a plain revert. It
 * is made here, when a read fails, and says of which call it is.
 */
export const failureOf = (call: Internal.Any, revert: Revert.Unknown): unknown =>
  about(revertOf(Internal.errorsOf(call), revert), failing(call, revert));

/**
 * An `AbiError` of the function says of which call it is. The error of a type of your own is the
 * program's, an `AbiError` too: it is as it was given.
 */
const ofCall = (error: unknown, call: Internal.Any): unknown =>
  Predicate.isObject(error) && functionOf(error) !== undefined
    ? about(error, failing(call, error))
    : error;

/** What the codec gave for a call, as an effect. */
const fromCall = <A>(result: Result.Result<A, Failed>, call: Internal.Any) =>
  Result.isSuccess(result)
    ? Effect.succeed(result.success)
    : Effect.fail(ofCall(unwrap(result.failure), call));

/**
 * The read of a call by a reader: its request asked with `call`, and the answer decoded. What
 * the function returns, or the error it reverts with. Raw bytes give the bytes returned.
 *
 * ```text
 * service   Transport
 * RPC       what the reader's `call` sends: with the reader that batches, eth_call to
 *           Multicall3 aggregate3 with the other reads of the same window
 * ```
 */
export const readBy =
  (reader: Pick<Reader, "call">): Reader["read"] =>
  (call: Internal.Any, options?: ReadOptions): Effect.Effect<any, any, Transport.Transport> =>
    Effect.flatMap(requestOf(call, options), (request) => past(call, request, reader.call));

/**
 * A request asked, and its answer decoded: what a read past the cache does. Asked as it is, or
 * as its function says (`Fn.optional`, `Fn.firstOf`), with no memory.
 */
const past = (call: Internal.Any, request: Request, sink: Sink) =>
  Effect.flatMap(
    Effect.catchTag(
      asked((call.data as Fn.Data<unknown> | undefined)?.fn, request, sink, undefined),
      "RevertUnknown",
      (revert) => Effect.fail(failureOf(call, revert)),
    ),
    (data) => fromCall(Internal.resultOf(call, data), call),
  );

/** A tag that moves: the block it names is not the same from one read to the next. */
export const moves = (block: ReadOptions["block"]): boolean =>
  typeof block === "string" && block !== "earliest";

/** What every read of one fiber shares: the options piped, how answers are kept, the transport. */
export interface Around {
  readonly options: Piped;
  readonly caching: Configuration;
  readonly transport: Transport.Transport["Service"];
}

/** What the fiber says of the reads it makes. */
export const aroundOf = (fiber: Fiber.Fiber<unknown, unknown>): Around => ({
  options: fiber.getRef(Options),
  caching: fiber.getRef(Caching),
  transport: Context.getUnsafe(
    fiber.context as Context.Context<Transport.Transport>,
    Transport.Transport,
  ),
});

/**
 * How a read is made: past the cache, as an effect, or as the read of a key in the memory of
 * its function, its request leaving by `sink`. `fresh` asks the node in any case, as
 * `Call.fresh`; `"atBlock"` does for a key that has a block.
 *
 * ```text
 * past the cache   raw bytes, a read of the state, `cache: false`, `gas`, an override, a
 *                  function the program keeps nothing for (`Call.caching(false)`,
 *                  `Call.rule(fn, false)`), and unless at a block hash, a function with no
 *                  rule, or a wallet given for no chain
 * the memory       Cache.get, or Cache.refresh when fresh, on the memory of the function
 * ```
 */
export const plan = (
  around: Around,
  call: Internal.Any,
  given: ReadOptions | undefined,
  sink: Sink,
  fresh?: "atBlock",
): Effect.Effect<any, any, Transport.Transport> | Pending => {
  const options: Piped = given === undefined ? around.options : merge(around.options, given);
  const request = requestFrom(call, options);
  if (Result.isFailure(request)) return fromCall(Result.fail(request.failure), call);
  const data = call.data;
  const settled = isSettled(options.block);
  if (
    typeof data !== "object" ||
    isOfState(call) ||
    options.cache === false ||
    changed(options) ||
    // the one condition: off, or no rule and not at a block hash
    !cached(around.caching, data.fn, settled) ||
    // a wallet given for no chain: the same read on its way can be of the chain it was on before
    (!settled && moving(around.transport))
  )
    return past(call, request.success, sink);
  const memory = memoryOf(around.caching, around.transport, data.fn);
  const key = keyOf(memory.blockless, request.success);
  // inside `Call.recorded`: the memory and the key; it gives what is still kept at its end
  options.note?.(memory, key);
  return {
    memory,
    key,
    fn: data.fn,
    request: request.success,
    fresh: options.fresh === true || (fresh === "atBlock" && !memory.blockless),
    sink,
  };
};

/** Whether two reads ask the same node, and wait for it alike. */
const sameAsker = (one: Asker | undefined, other: Asker): boolean =>
  one?.transport === other.transport && Equal.equals(one.patience, other.patience);

/**
 * The read of a key in its memory: kept, on its way, or looked up; asked again when fresh. A
 * revert is kept as the node gave it, and decoded here with the reader's own call. A read that
 * failed for the node of another reader, or under its time limit, is asked again of this one's.
 */
export const run = (
  pending: Pending,
  call: Internal.Any,
): Effect.Effect<any, any, Transport.Transport> =>
  Effect.provideService(
    Effect.catch(
      pending.fresh
        ? Cache.refresh(pending.memory.cache, pending.key)
        : Cache.get(pending.memory.cache, pending.key),
      (error) =>
        Effect.withFiber((fiber) => {
          if ((error as Revert.Unknown)?._tag === "RevertUnknown") {
            return Effect.fail(failureOf(call, error as Revert.Unknown));
          }
          // The failure of a node is not kept, so the next read of the key is a new one. Readers
          // of the same node with the same patience share it: each asking in its turn would make
          // the last one wait as many times as there are readers.
          return isOfNode(error) && !sameAsker(under.get(error as object), askerOf(fiber))
            ? run(pending, call)
            : Effect.fail(ofCall(error, call));
        }),
    ),
    Pending,
    pending,
  ) as Effect.Effect<any, any, Transport.Transport>;

/**
 * The read of a call by a reader, through the memory of its function: what every reader is
 * given (`complete.ts`). Its request leaves by the reader's `call`.
 *
 * ```text
 * service   Transport
 * RPC       none for an answer kept or on its way; else what the reader's `call` sends
 * ```
 */
export const readOf =
  (reader: Pick<Reader, "call">): Reader["read"] =>
  (call: Internal.Any, options?: ReadOptions): Effect.Effect<any, any, Transport.Transport> =>
    Effect.withFiber((fiber) => {
      const planned = plan(aroundOf(fiber), call, options, reader.call);
      return "memory" in planned ? run(planned, call) : planned;
    });
