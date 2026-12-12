/**
 * Calls: a message to a contract as a plain object, the shape of an `eth_call`
 * or of a transaction: `{ to, data, value }`. The data is a function's
 * (`Erc20.balanceOf(owner)`) or raw bytes. Building one does nothing:
 * `Call.read` reads one, and `Tx.send` sends one.
 */
import { type Context, type Duration, Effect, type Result, Schema } from "effect";
import type * as Fn from "../contract/Fn.ts";
import * as Internal from "../contract/internal/call.ts";
import * as Known from "../contract/internal/known.ts";
import { written } from "../contract/internal/text.ts";
import * as Revert from "../contract/Revert.ts";
import { effectOf } from "../abi/codec/parameters.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { RpcError } from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as BlockOverride from "../rpc/shapes/execution/BlockOverride.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type * as Transport from "../transport/service.ts";
import { Block } from "./read.ts";
import { Reader as reader } from "./Reader.ts";

export { all } from "./all.ts";
export { batching } from "./batching/batching.ts";
export { direct } from "./direct.ts";
export { read } from "./read.ts";
export { balance, baseFee, blockHash, blockNumber, chainId, gasLimit, timestamp } from "./state.ts";

/**
 * A call that reads: the data of a function that only reads (`view` or `pure`), at an
 * address. `A` is what it gives, `E` the errors it reverts with, `F` what its types of your
 * own fail with (`Abi.mapOrFail`).
 */
export interface Read<out A = unknown, out E = never, out F = never> {
  readonly to: Address.Address;
  readonly data: Fn.Data<A, E, "view" | "pure", F>;
  /** A read sends no ether. */
  readonly value?: undefined;
}

/** Raw bytes at an address, read as bytes. Without `to`, the bytes run as the code of a deployment. */
export interface Raw {
  readonly to?: Address.Address | undefined;
  readonly data: Hex.Hex;
}

/**
 * A call to send or simulate: a function's data at an address, raw bytes, or ether alone.
 * `value` is there only where the function is payable, or beside raw bytes. Without `to`, a
 * deployment. `A` is what its function returns, `E` the errors it reverts with, `F` what its
 * types of your own fail with (`Abi.mapOrFail`).
 *
 * ```text
 * { to, data: Weth.deposit(), value }      a payable function: value allowed
 * { to, data: Erc20.transfer(to, n) }      any function: no value
 * { to, data: "0x…", value }               raw bytes
 * { to, value }                            ether alone
 * { data: bytecode }                       no `to`: a deployment
 * ```
 *
 * The data of a function whose mutability is not known, one of a JSON ABI read at run time,
 * goes without a value, as that of a name several functions share when one of them is not
 * payable.
 */
export type Call<A = unknown, E = never, F = never> =
  | {
      readonly to: Address.Address;
      readonly data: Fn.Data<A, E, "payable", F>;
      /** Wei sent with the call. */
      readonly value?: bigint | undefined;
    }
  | {
      readonly to: Address.Address;
      readonly data: Fn.Data<A, E, Fn.Mutability, F>;
      readonly value?: undefined;
    }
  | {
      readonly to?: Address.Address | undefined;
      readonly data?: Hex.Hex | undefined;
      readonly value?: bigint | undefined;
    };

/** What any read can fail with, beyond the errors its function declares. */
export type Error = Revert.Revert | AbiError | Transport.Error;

/**
 * The Schema of {@link Error}: a revert, an `AbiError`, an `RpcError` or a `TransportError`,
 * each written as its tag and its fields, and read back as its class.
 */
export const Error = Schema.Union([
  Known.revertReason(),
  Known.revertPanic(),
  Known.revertUnknown(),
  Known.abiError(),
  RpcError,
  TransportError,
]);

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

/** How reads are merged into multicalls. */
export interface Batching {
  /**
   * How long a group waits for more calls. Default 0: it takes the reads issued before the
   * program waits for anything, and leaves a microtask later. No clock is read.
   */
  readonly window?: Duration.Input;
  /** The most calls one `eth_call` carries. Default 1,000. */
  readonly maxCalls?: number;
  /** The most calldata one `eth_call` carries, in bytes. Default 256 KiB, which a thousand calls fit in. */
  readonly maxBytes?: number;
  /**
   * The aggregator to call. By default the Multicall3 of the chain the transport was given
   * for, from the block it was deployed in, and deployless where the chain has none. For a
   * transport that was given for no chain: Multicall3 at its usual address, deployless
   * without it.
   */
  readonly multicall?: Address.Address | "deployless";
}

/** One read as a reader gets it: encoded, with its block decided. */
export interface Request {
  readonly to: Address.Address | undefined;
  readonly data: Hex.Hex;
  /** Already resolved: `"latest"` when nothing was said. */
  readonly block: BlockId.BlockId;
  readonly from?: Address.Address;
  readonly gas?: bigint;
  readonly stateOverride?: StateOverride.StateOverride;
  readonly blockOverride?: BlockOverride.BlockOverride;
  /** Whether the read may share an `eth_call` with others. */
  readonly batch: boolean;
  /** Set for `Call.blockNumber` and its kind: lets a reader use the plain `eth_` method. */
  readonly state?:
    | { readonly _tag: "blockNumber" | "timestamp" | "chainId" | "baseFee" | "gasLimit" }
    | { readonly _tag: "balance"; readonly account: Address.Address }
    | { readonly _tag: "blockHash"; readonly block: bigint };
}

/** Runs `eth_call`s. Replace it to change how reads reach the node. */
export interface Reader {
  /** The returned bytes, or the revert data as a failure. */
  readonly call: (
    request: Request,
  ) => Effect.Effect<Hex.Hex, Revert.Unknown | Transport.Error, Transport.Transport>;
  /** Several at once, each with its own outcome. Optional: `Call.all` uses it to leave without waiting. */
  readonly callMany?: (
    requests: ReadonlyArray<Request>,
  ) => Effect.Effect<
    ReadonlyArray<Result.Result<Hex.Hex, Revert.Unknown>>,
    Transport.Error,
    Transport.Transport
  >;
}

// Read when this module loads: the file that makes it imports nothing that leads back here.
/** The reader reads go through: a reference, whose default is the one that batches them. */
export const Reader: Context.Reference<Reader> = reader;

/**
 * A stable name for a call: a cache key. The address, the signature of the
 * function, the arguments and the value, as text. Nothing is encoded, so it
 * cannot fail.
 */
export const key = (call: Call<any, any, any>): string =>
  written(
    typeof call.data === "object"
      ? [call.to, call.data.fn.signature, call.data.args, call.value ?? 0n]
      : [call.to, call.data ?? "0x", [], call.value ?? 0n],
  );

/**
 * The call as a transaction carries it. The only place a call is encoded. An argument a type
 * of your own refuses fails with its error, beside `AbiError`.
 */
export const encode = <F = never>(call: Call<any, any, F>): Effect.Effect<Encoded, AbiError | F> =>
  effectOf(() => Internal.encode(call)) as Effect.Effect<Encoded, AbiError | F>;

/** Every read inside `effect` is made at `block`. */
export const withBlock =
  (block: BlockId.BlockId) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(effect, Block, block);
