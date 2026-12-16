/**
 * One read: a call encoded, asked of a reader, and its answer decoded. The same for every
 * reader: `Call.batching`, `Call.direct` and `Call.reader` are given it (`complete.ts`).
 */
import { Cache, Context, Effect, type Fiber, Result } from "effect";
import { fromCodec, unwrap } from "../abi/codec/parameters.ts";
import * as Internal from "../contract/internal/call.ts";
import { decode as revertOf } from "../contract/internal/error.ts";
import type * as Revert from "../contract/Revert.ts";
import type * as Hex from "../primitives/Hex.ts";
import { encodeInput } from "../contract/internal/function.ts";
import * as Transport from "../transport/service.ts";
import type { Reader, ReadOptions, Request } from "./Call.ts";
import { merge } from "../internal/merge.ts";
import { Caching, type Configuration, type Memory } from "./cache/configuration.ts";
import { keyOf, memoryOf, Pending, type Sink } from "./cache/memory.ts";

export { resultOf } from "../contract/internal/call.ts";

const none: ReadOptions = {};

/**
 * How the reads inside an effect are made, as the piped options said it around them:
 * `Call.block`, `Call.from`, `Call.gas`, `Call.stateOverride`, `Call.blockOverride`,
 * `Call.unbatched`. What a verb is given as its argument wins.
 */
export const Options: Context.Reference<ReadOptions> = Context.Reference<ReadOptions>(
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

/** What a read sets of the options that make it a call of its own. An option left `undefined` is not set. */
const alone = ({ from, gas, stateOverride, blockOverride }: ReadOptions) =>
  Object.fromEntries(
    Object.entries({ from, gas, stateOverride, blockOverride }).filter(
      ([, option]) => option !== undefined,
    ),
  ) as Pick<Request, "from" | "gas" | "stateOverride" | "blockOverride">;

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
    return fromCodec(requestFrom(call, given === undefined ? said : merge(said, given)));
  });

/** The request of a call, under options already merged. */
const requestFrom = (call: Internal.Any, options: ReadOptions) =>
  Result.map(Internal.encode(call), ({ to, data }): Request => {
    const set = alone(options);
    return {
      to,
      data,
      block: options.block ?? "latest",
      ...set,
      batch: (options.batch ?? true) && Object.keys(set).length === 0,
      ...(isOfState(call) ? { state: call.state } : {}),
    };
  });

/** What a call that reverted fails with: an error its function declares, or a plain revert. */
export const failureOf = <E>(call: Internal.Any, data: Hex.Hex): E | Revert.Revert =>
  revertOf(Internal.errorsOf(call), data) as E | Revert.Revert;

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

/** A request asked as it is, and its answer decoded: what a read past the cache does. */
const past = (call: Internal.Any, request: Request, sink: Sink) =>
  Effect.flatMap(
    Effect.catchTag(sink(request), "RevertUnknown", (revert) =>
      Effect.fail(failureOf(call, revert.data)),
    ),
    (data) => fromCodec(Internal.resultOf(call, data)),
  );

/** A tag that moves: the block it names is not the same from one read to the next. */
export const moves = (block: ReadOptions["block"]): boolean =>
  typeof block === "string" && block !== "earliest";

/** A read, planned: past the cache, or a key in the memory of its function. */
export type Planned =
  | { readonly _tag: "Past"; readonly read: Effect.Effect<any, any, Transport.Transport> }
  | {
      readonly _tag: "Kept";
      readonly memory: Memory;
      readonly key: string;
      readonly pending: Pending;
    };

/** What every read of one fiber shares: the options piped, how answers are kept, the transport. */
export interface Around {
  readonly options: ReadOptions;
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
 * How a read is made: past the cache, or through the memory of its function, its request
 * leaving by `sink`. `fresh` asks the node in any case, as `Call.fresh`; `"atBlock"` does for
 * a key that has a block.
 *
 * ```text
 * past the cache   raw bytes, a read of the state, `cache: false`, `gas`, an override
 * the memory       Cache.get, or Cache.refresh when fresh, on the memory of the function
 * ```
 */
export const plan = (
  around: Around,
  call: Internal.Any,
  given: ReadOptions | undefined,
  sink: Sink,
  fresh?: "atBlock",
): Planned => {
  const options = given === undefined ? around.options : merge(around.options, given);
  const data = call.data;
  if (
    typeof data !== "object" ||
    isOfState(call) ||
    options.cache === false ||
    options.gas !== undefined ||
    options.stateOverride !== undefined ||
    options.blockOverride !== undefined
  ) {
    const request = requestFrom(call, options);
    return {
      _tag: "Past",
      read: Result.isSuccess(request)
        ? past(call, request.success, sink)
        : Effect.fail(unwrap(request.failure)),
    };
  }
  const encoded = encodeInput(data.fn, data.args);
  if (Result.isFailure(encoded))
    return { _tag: "Past", read: Effect.fail(unwrap(encoded.failure)) };
  const { from } = options;
  const request: Request = {
    to: call.to,
    data: encoded.success,
    block: options.block ?? "latest",
    ...(from !== undefined && { from }),
    batch: (options.batch ?? true) && from === undefined,
  };
  const memory = memoryOf(around.caching, around.transport, data.fn);
  return {
    _tag: "Kept",
    memory,
    key: keyOf(memory.blockless, request),
    pending: {
      fn: data.fn,
      request,
      fresh: options.fresh === true || (fresh === "atBlock" && !memory.blockless),
      sink,
    },
  };
};

/** The read of a key in its memory: kept, on its way, or looked up; asked again when fresh. */
export const run = ({ memory, key, pending }: Extract<Planned, { _tag: "Kept" }>) =>
  pending.fresh ? Cache.refresh(memory.cache, key) : Cache.get(memory.cache, key);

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
      return planned._tag === "Past"
        ? planned.read
        : (Effect.provideService(run(planned), Pending, planned.pending) as Effect.Effect<
            any,
            any,
            Transport.Transport
          >);
    });
