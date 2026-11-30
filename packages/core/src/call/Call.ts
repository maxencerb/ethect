/**
 * Calls: a message to a contract as a plain value. Building one does nothing.
 * A call of a view function is also the effect of reading it, and any call
 * can be sent as a transaction.
 */
import { Effect } from "effect";
import type * as Fn from "../contract/Fn.ts";
import * as Internal from "../contract/internal/call.ts";
import { written } from "../contract/internal/text.ts";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as BlockOverride from "../rpc/shapes/execution/BlockOverride.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type * as Transport from "../transport/service.ts";
import { Block } from "./read.ts";

export { all } from "./all.ts";
export { type Batching, batching } from "./batching/batching.ts";
export { direct } from "./direct.ts";
export { read } from "./read.ts";
export { Reader, type Request } from "./Reader.ts";
export { balance, baseFee, blockHash, blockNumber, chainId, gasLimit, timestamp } from "./state.ts";

/** The key under which a call holds what reading it gives and fails with. */
export const TypeId = "~@ethect/core/Call";

/** A message to a contract. Plain data: building one does nothing. */
export interface Call<out A, out E = never> {
  readonly [TypeId]: { readonly _A: (_: never) => A; readonly _E: (_: never) => E };
  /** The function called. Absent for a raw call. */
  readonly fn: Fn.Any | undefined;
  /** Absent for a deployment. */
  readonly to: Address.Address | undefined;
  readonly args: ReadonlyArray<unknown>;
  readonly value: bigint;
  /** The bytes of a raw call. */
  readonly data?: Hex.Hex;
}

/** A call of a view or pure function: also the effect of reading it. */
export interface View<out A, out E = never>
  extends Call<A, E>, Effect.Effect<A, E | Error, Transport.Transport> {}

/** What any read can fail with, beyond the errors its function declares. */
export type Error = Revert.Revert | AbiError | Transport.Error;

/** A call as a transaction carries it. */
export interface Encoded {
  readonly to: Address.Address | undefined;
  readonly data: Hex.Hex;
  readonly value: bigint;
}

/** How a read is made. */
export interface ReadOptions {
  /** The block to read at. Default `"latest"`. */
  readonly block?: BlockId.BlockId;
  /** `msg.sender`. Keeps the call out of the multicall. */
  readonly from?: Address.Address;
  readonly gas?: bigint;
  readonly stateOverride?: StateOverride.StateOverride;
  readonly blockOverride?: BlockOverride.BlockOverride;
  /** `false` sends the call as its own `eth_call`. Default `true`. */
  readonly batch?: boolean;
}

/** A raw call: no ABI, the bytes as they are. Without `to`, a deployment. */
export const make = (call: {
  readonly to?: Address.Address;
  readonly data?: Hex.Hex;
  readonly value?: bigint;
}): Call<Hex.Hex, never> => ({
  [TypeId]: Internal.variance,
  fn: undefined,
  to: call.to,
  args: [],
  value: call.value ?? 0n,
  data: call.data ?? "0x",
});

/**
 * A stable name for a call: a cache key. The address, the signature of the
 * function, the arguments and the value, as text. Nothing is encoded, so it
 * cannot fail.
 */
export const key = (call: Call<any, any>): string =>
  written([call.to, call.fn?.signature ?? call.data, call.args, call.value]);

/** The call as a transaction carries it. The only place a call is encoded. */
export const encode = (call: Call<any, any>): Effect.Effect<Encoded, AbiError> =>
  Effect.fromResult(Internal.encode(call));

/** Every read inside `effect` is made at `block`. */
export const withBlock =
  (block: BlockId.BlockId) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(effect, Block, block);
