/** One read: a call encoded, asked of the reader, and its answer decoded. */
import { Context, Effect } from "effect";
import { fromCodec } from "../abi/codec/parameters.ts";
import * as Internal from "../contract/internal/call.ts";
import { decode as revertOf } from "../contract/internal/error.ts";
import type * as Revert from "../contract/Revert.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Transport from "../transport/service.ts";
import type { Error, Raw, Read, ReadOptions } from "./Call.ts";
import { Reader, type Request } from "./Reader.ts";

export { resultOf } from "../contract/internal/call.ts";

/** The block every read of a program is made at, when `Call.withBlock` said one. */
export const Block: Context.Reference<BlockId.BlockId | undefined> = Context.Reference<
  BlockId.BlockId | undefined
>("@ethect/core/Call/Block", { defaultValue: () => undefined });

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
 * The request of a read: the call encoded, at the block the options say, else
 * the one of `Call.withBlock`, else the latest. A sender, a gas limit or an
 * override keeps it out of a batch, since a batch is one call from one sender.
 */
export const requestOf = (
  call: Internal.Any,
  options: ReadOptions = {},
): Effect.Effect<Request, unknown> =>
  Effect.gen(function* () {
    // an `AbiError`, or the error of a type of your own: what the read's type says it fails with
    const { to, data } = yield* fromCodec(Internal.encode(call));
    const set = alone(options);
    return {
      to,
      data,
      block: options.block ?? (yield* Block) ?? "latest",
      ...set,
      batch: (options.batch ?? true) && Object.keys(set).length === 0,
      ...(isOfState(call) ? { state: call.state } : {}),
    };
  });

/** What a call that reverted fails with: an error its function declares, or a plain revert. */
export const failureOf = <E>(call: Internal.Any, data: Hex.Hex): E | Revert.Revert =>
  revertOf(Internal.errorsOf(call), data) as E | Revert.Revert;

/**
 * Reads a call, `{ to, data: Erc20.balanceOf(owner) }`: what its function returns, or the error
 * it reverts with. Raw bytes give the bytes returned. A state read, `Call.blockNumber`, is a
 * call too.
 *
 * ```text
 * service   Call.Reader (a reference: its default batches)
 * RPC       eth_call to Multicall3 aggregate3, with the other reads of the same window.
 *           With `batch: false`, `from`, `gas` or an override: its own eth_call
 * ```
 */
export const read: {
  // what a call gives is read off its type, so that the data of a name several functions share,
  // a union, gives each of theirs
  <C extends Read<any, any, any>>(
    call: C,
    options?: ReadOptions,
  ): Effect.Effect<
    C extends Read<infer A, any, any> ? A : never,
    (C extends Read<any, infer E, infer F> ? E | F : never) | Error,
    Transport.Transport
  >;
  (call: Raw, options?: ReadOptions): Effect.Effect<Hex.Hex, Error, Transport.Transport>;
} = (call: Internal.Any, options?: ReadOptions): Effect.Effect<any, any, Transport.Transport> =>
  Effect.gen(function* () {
    const request = yield* requestOf(call, options);
    const reader = yield* Reader;
    const data = yield* Effect.catchTag(reader.call(request), "RevertUnknown", (revert) =>
      Effect.fail(failureOf(call, revert.data)),
    );
    return yield* fromCodec(Internal.resultOf(call, data));
  });
