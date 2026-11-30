/** One read: a call encoded, asked of the reader, and its answer decoded. */
import { Context, Effect } from "effect";
import * as Internal from "../contract/internal/call.ts";
import { decode as revertOf } from "../contract/internal/error.ts";
import { TypeId as FnTypeId } from "../contract/internal/function.ts";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Transport from "../transport/service.ts";
import type { Call, Error, ReadOptions, View } from "./Call.ts";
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
  call: Call<any, any>,
  options: ReadOptions = {},
): Effect.Effect<Request, AbiError> =>
  Effect.gen(function* () {
    const { to, data } = yield* Effect.fromResult(Internal.encode(call));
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
export const failureOf = <E>(call: Call<any, E>, data: Hex.Hex): E | Revert.Revert =>
  revertOf(call.fn?.[FnTypeId].errors ?? [], data) as E | Revert.Revert;

/** Reads a call: what its function returns, or the error it reverts with. */
export const read = <A, E>(
  call: View<A, E>,
  options?: ReadOptions,
): Effect.Effect<A, E | Error, Transport.Transport> =>
  Effect.gen(function* () {
    const request = yield* requestOf(call, options);
    const reader = yield* Reader;
    const data = yield* Effect.catchTag(reader.call(request), "UnknownRevert", (revert) =>
      Effect.fail(failureOf(call, revert.data)),
    );
    return (yield* Effect.fromResult(Internal.resultOf(call, data))) as A;
  });
