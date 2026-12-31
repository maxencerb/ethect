/**
 * Calls: a message to a contract, the shape of an `eth_call` or of a transaction:
 * `{ to, data, value }`. A contract at an address gives them, `Erc20(USDC).balanceOf(owner)`,
 * as the data of a function does, `Erc20.balanceOf(owner).at(USDC)`. A call of a function that
 * only reads is an effect: run, it is read. Any other is data: `Tx.send` sends it.
 */
import { type Context, type Duration, Effect, type Pipeable, type Result, Schema } from "effect";
import type * as Fn from "../contract/Fn.ts";
import * as Internal from "../contract/internal/call.ts";
import * as Known from "../contract/internal/known.ts";
import { written } from "../contract/internal/text.ts";
import * as Revert from "../contract/Revert.ts";
import { effectOf } from "../abi/codec/parameters.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { rpcError, transportError } from "../errors/schemas.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as BlockOverride from "../rpc/shapes/execution/BlockOverride.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type * as Transport from "../transport/service.ts";
import { Read as Bound } from "../contract/internal/bound.ts";
import { merge } from "../internal/merge.ts";
import { Options } from "./read.ts";
import { Reader as reader } from "./Reader.ts";
import type { StateReads } from "./stateReads.ts";

export type { How } from "./complete.ts";

export { all } from "./all.ts";
export type { Answers, Calls, Failures, Outcomes } from "./all.ts";
export { callOf, contractTags } from "./failed.ts";
export type { Failed } from "./failed.ts";
export { cacheKey, cacheOf, caching, forget, rule } from "./cache/caching.ts";
export type { Caching, Rule } from "./cache/caching.ts";
export type { Dehydrated, FunctionCaching, Store } from "./cache/configuration.ts";
export { dehydrate, recorded } from "./cache/dehydrate.ts";
export { hydrate } from "./cache/hydrate.ts";
export { batching } from "./batching/batching.ts";
export { ccipRead } from "./ccip/ccipRead.ts";
export { reader } from "./complete.ts";
export { direct } from "./directly.ts";
export { attribution, suffix } from "./suffix.ts";
export { balance, baseFee, blockHash, blockNumber, chainId, gasLimit, timestamp } from "./state.ts";

/**
 * A read, as data: the data of a function that only reads (`view` or `pure`), at an address.
 * What `Call.all` takes. `A` is what it gives, `E` the errors it reverts with, `F` what its
 * types of your own fail with (`Abi.mapOrFail`).
 */
export interface View<out A = unknown, out E = never, out F = never> {
  readonly to: Address.Address;
  readonly data: Fn.Data<A, E, "view" | "pure", F>;
  /** A read sends no ether. */
  readonly value?: undefined;
}

/**
 * A call that reads, `Erc20(USDC).balanceOf(owner)`: an effect. Run, it gives what the function
 * returns, or fails with the error it reverts with. It is still the data it was made of, so
 * `Call.all` takes it. Its options are piped: `Call.block(n)`. A function with a rule, `cache` on
 * its definition, as `decimals` of `Erc20`, answers from memory while the rule holds: `Call.fresh`
 * asks.
 *
 * ```text
 * service   Call.Reader (a transport's layer gives it), Transport
 * RPC       none for an answer kept. Else eth_call to Multicall3 aggregate3, with the other
 *           reads of the same window. With from, gas or an override, or on Call.direct: an
 *           eth_call of its own
 * ```
 */
export interface Read<out A = unknown, out E = never, out F = never>
  extends View<A, E, F>, Effect.Effect<A, E | F | Error, Reader | Transport.Transport> {}

/**
 * A call that writes, `Erc20(USDC).transfer(to, amount)`: data, sent with `Tx.send`. It is no
 * effect: nothing is signed by running it.
 */
export interface Write<
  out A = unknown,
  out E = never,
  out M extends Fn.Mutability = "nonpayable",
  out F = never,
>
  extends Pipeable.Pipeable {
  readonly to: Address.Address;
  readonly data: Fn.Data<A, E, M, F>;
  /** Wei sent with the call: only a payable function takes some (`Tx.value`). */
  readonly value?: M extends "payable" ? bigint | undefined : undefined;
}

/** The data of a deployment: a constructor with its arguments, and the bytecode they go after. */
export interface CreationData<
  out A = Hex.Hex,
  out E = never,
  out M extends Fn.Mutability = Fn.Mutability,
  out F = never,
> extends Fn.Data<A, E, M, F> {
  readonly bytecode: string;
}

/**
 * A deployment, as data: a constructor with its arguments, and no address. `Deploy` gives one, and
 * `Tx.send` sends it. What it returns, which `Tx.simulate` gives, is the code the contract is left
 * with.
 */
export interface Creation<
  out E = never,
  out M extends "payable" | "nonpayable" = "nonpayable",
  out F = never,
>
  extends Pipeable.Pipeable {
  readonly to?: undefined;
  /** The constructor and its arguments, and the bytecode they are put after. */
  readonly data: CreationData<Hex.Hex, E, M, F>;
  /** Wei sent with the deployment: only a payable constructor takes some (`Tx.value`). */
  readonly value?: M extends "payable" ? bigint | undefined : undefined;
}

/**
 * The call that the data of a function makes at an address: read when it only reads, sent
 * otherwise.
 */
export type Of<D> =
  D extends Fn.Data<infer A, infer E, infer M, infer F>
    ? M extends "view" | "pure"
      ? Read<A, E, F>
      : Write<A, E, M, F>
    : never;

/**
 * Raw bytes at an address, read as bytes. Without `to`, the bytes run as the code of a deployment.
 */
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
 * { to, value }                            ether alone: it takes a `to`
 * deployVault(token, cap)                  a constructor's data and no `to`: a deployment (`Deploy`)
 * { data: "0x…" }                          raw bytes and no `to`: a deployment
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
      readonly to?: undefined;
      readonly data: CreationData<A, E, "payable", F>;
      readonly value?: bigint | undefined;
    }
  | {
      readonly to?: undefined;
      readonly data: CreationData<A, E, Fn.Mutability, F>;
      readonly value?: undefined;
    }
  | {
      readonly to: Address.Address;
      readonly data?: Hex.Hex | undefined;
      readonly value?: bigint | undefined;
    }
  | {
      readonly to?: Address.Address | undefined;
      readonly data: Hex.Hex;
      readonly value?: bigint | undefined;
    };

/** What any read can fail with, beyond the errors its function declares. */
export type Error = Revert.Revert | AbiError | Transport.Error;

/**
 * Schema: reads and writes an {@link Error}: a revert, an `AbiError`, an `RpcError` or a
 * `TransportError`, each written as its tag and its fields, and read back as its class.
 */
export const Error = Schema.Union([
  Known.revertReason(),
  Known.revertPanic(),
  Known.revertUnknown(),
  Known.abiError(),
  rpcError(),
  transportError(),
]);

/** A call as a transaction carries it. */
export interface Encoded {
  readonly to: Address.Address | undefined;
  readonly data: Hex.Hex;
  readonly value: bigint;
}

/**
 * How a read is made: the keys of `Call.all`, and what `Call.block`, `Call.from`, `Call.gas`,
 * `Call.stateOverride`, `Call.blockOverride` and `Call.unbatched` say piped. A key given wins
 * over what is piped; a key given as `undefined` is not set, and what is piped holds.
 */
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
  /**
   * `true`: ask the node even when an answer is kept, and keep the new one in its place
   * (`Cache.refresh`). Default `false`. Piped: `Call.fresh`.
   */
  readonly fresh?: boolean;
  /**
   * `false`: ask the node and keep nothing, past the memory of the function: the read joins no
   * read on its way, and none joins it. The reader that batches still sends the same call of
   * one wave once, whoever asks it. Default `true`. Piped: `Call.uncached`.
   */
  readonly cache?: boolean;
}

/** How reads are merged into multicalls. */
export interface Batching {
  /**
   * How long reads wait for others, from the first one. Default 0: those issued before the
   * program waits for anything leave together, a microtask later. No clock is read.
   */
  readonly window?: Duration.Input;
  /** The most calls one `eth_call` carries. Default 1,000. */
  readonly maxCalls?: number;
  /**
   * The most calldata one `eth_call` carries, in bytes. Default 256 KiB, which a thousand calls fit
   * in.
   */
  readonly maxBytes?: number;
  /**
   * The most gas the calls of one `eth_call` may take together, counted with the `gas` their
   * functions say: a call whose function says none, or a `gas` that is no positive number,
   * counts 0. Default 50,000,000, Geth's
   * `--rpc.gascap`: past a node's cap, `aggregate3` runs out of gas and the calls at its end
   * fail. A call that says more than it is a request alone.
   */
  readonly maxGas?: bigint;
  /**
   * The aggregator to call. By default the Multicall3 of the chain the transport was given
   * for, from the block it was deployed in, and deployless where the chain has none. For a
   * transport that was given for no chain: Multicall3 at its usual address, deployless
   * without it.
   */
  readonly multicall?: Address.Address | "deployless";
}

/** Which servers offchain lookups may ask. */
export interface CcipRead {
  /**
   * The only hosts asked, as a URL writes them: `"gateway.example.com"`, or with its port,
   * `"localhost:8787"`. A URL on another host is passed over. Default: any host with a
   * public domain name. An IP address, a name with no dot, or one of a private network, such as
   * `vault.internal`, is asked only once it is named here.
   *
   * Only `https` is asked, but for a gateway on the program's own machine: `localhost`,
   * `127.0.0.1` or `[::1]`, once named here.
   *
   * They are those of the reads of the program. The lookups of names have the `hosts` of
   * `Ens.layer`, also over this layer.
   */
  readonly hosts?: ReadonlyArray<string> | undefined;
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
  /**
   * The most gas the call takes, as its function says (`gas`): what the batching reader counts
   * against `maxGas`. Never sent: the `gas` of an `eth_call` is `gas`.
   */
  readonly weight?: bigint;
  /** Set for `Call.blockNumber` and its kind: lets a reader use the plain `eth_` method. */
  readonly state?: State;
  /** `false`: who asks follows offchain lookups itself. `Call.ccipRead` below leaves them to it. */
  readonly follow?: false;
}

/**
 * What a read of the state of the chain reads, and `reads`, what reads it:
 * `state.reads.plain(state, block)` is the plain `eth_` method. The call brings it, so that a
 * program that reads no state ships none of it.
 */
export type State = { readonly reads: StateReads } & (
  | { readonly _tag: "BlockNumber" | "Timestamp" | "ChainId" | "BaseFee" | "GasLimit" }
  | { readonly _tag: "Balance"; readonly account: Address.Address }
  | { readonly _tag: "BlockHash"; readonly block: bigint }
);

/**
 * What reads calls: how a request reaches the node, and the read of a call. A layer gives it:
 * `Transport.layer`, `Call.batching`, `Call.direct`, or `Call.reader` for one of your own.
 */
export interface Reader {
  /**
   * Reads a call: what its function returns, or the error it reverts with. Raw bytes give the
   * bytes returned. What a call run as an effect asks. The same for every reader: the layers
   * that give a reader put it there.
   */
  readonly read: {
    <A, E, F>(
      call: View<A, E, F>,
      options?: ReadOptions,
    ): Effect.Effect<A, E | F | Error, Transport.Transport>;
    (call: Raw, options?: ReadOptions): Effect.Effect<Hex.Hex, Error, Transport.Transport>;
  };
  /** The returned bytes, or the revert data as a failure. */
  readonly call: (
    request: Request,
  ) => Effect.Effect<Hex.Hex, Revert.Unknown | Transport.Error, Transport.Transport>;
  /**
   * Several at once, each with its own outcome. Optional: `Call.all` uses it to leave without
   * waiting.
   */
  readonly callMany?: (
    requests: ReadonlyArray<Request>,
  ) => Effect.Effect<
    ReadonlyArray<Result.Result<Hex.Hex, Revert.Unknown>>,
    Transport.Error,
    Transport.Transport
  >;
}

// Read when this module loads: the file that makes it imports nothing that leads back here.
/**
 * Service: the reader every read asks for, with no default. A program without one does not compile.
 * `Transport.layer` and `Transport.chains` give the one that batches; `Transport.bare` gives none.
 */
export const Reader: Context.Service<Reader, Reader> = reader;

/**
 * Gives a stable name for a call: a cache key. The address, the signature of the function, the
 * arguments and the value, as text. A constructor is named by its bytecode: every contract has one
 * of the same name. Nothing is encoded, so it cannot fail. An argument of a type of your own is
 * written as JSON has it: two that JSON writes alike, as any two `Map`s, have one key.
 */
export const key = (call: Call<any, any, any>): string => {
  if (typeof call.data !== "object")
    return written([call.to, call.data ?? "0x", [], call.value ?? 0n]);
  const { fn, args, suffix } = call.data;
  const named = "bytecode" in call.data ? fn.selector : fn.signature;
  const after = suffix === undefined ? [] : [suffix];
  return written([call.to, named, args, call.value ?? 0n, ...after]);
};

/**
 * Encodes the call as a transaction carries it. The only place a call is encoded. An argument a
 * type of your own refuses fails with its error, beside `AbiError`.
 */
export const encode = <F = never>(call: Call<any, any, F>): Effect.Effect<Encoded, AbiError | F> =>
  effectOf(() => Internal.encode(call)) as Effect.Effect<Encoded, AbiError | F>;

const said =
  (more: ReadOptions) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.updateService(effect, Options, (options) => merge(options, more));

/**
 * Reads with raw bytes at an address: run, it gives the bytes returned. Without `to`, the bytes run
 * as the code of a deployment. It is still `{ to, data }`, so `Call.all` takes it.
 *
 * ```text
 * service   Call.Reader, Transport
 * RPC       eth_call to Multicall3 aggregate3, with the other reads of the same window
 * ```
 */
export const raw = (call: Raw): RawRead => new Bound(call.to, call.data) as never;

/**
 * Raw bytes at an address, as a call that reads (`Call.raw`): an effect that gives the bytes
 * returned.
 */
export interface RawRead extends Raw, Effect.Effect<Hex.Hex, Error, Reader | Transport.Transport> {}

/**
 * Option: every read inside is made at `block`: a number, a hash, or a tag, as `"pending"` for the
 * flashblocks of a node that has them. The key `block` of `Call.all` says the same, and wins.
 */
export const block = (
  at: BlockId.BlockId,
): (<A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>) => said({ block: at });

/** Option: every read inside is made as `from`: `msg.sender`. Each is then a call of its own. */
export const from = (
  sender: Address.Address,
): (<A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>) => said({ from: sender });

/** Option: every read inside is given this much gas. Each is then a call of its own. */
export const gas = (
  limit: bigint,
): (<A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>) => said({ gas: limit });

/**
 * Option: every read inside sees this state in place of the chain's. Each is then a call of its
 * own.
 */
export const stateOverride = (
  state: StateOverride.StateOverride,
): (<A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>) =>
  said({ stateOverride: state });

/**
 * Option: every read inside sees this block in place of the one it is made at. Each is then a call
 * of its own.
 */
export const blockOverride = (
  fields: BlockOverride.BlockOverride,
): (<A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>) =>
  said({ blockOverride: fields });

/**
 * Option: every read inside is its own `eth_call`, out of the multicall: the key `batch: false`.
 */
export const unbatched: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R> = said({
  batch: false,
});

/**
 * Option: every read inside asks the node even when an answer is kept, and keeps the new one in its
 * place for every reader (`Cache.refresh`): the key `fresh: true`. A read on its way is not joined.
 * A fresh read that fails drops the kept answer: the next read asks the node. Two fresh reads at
 * once ask twice: on `Call.direct`, two requests; the reader that batches sends the same call of
 * one wave once. A function with no rule keeps nothing to refresh: it is asked, as always.
 *
 * ```text
 * service   none: it sets what the reads inside it are
 * RPC       none of its own; each read inside asks the node
 * ```
 */
export const fresh: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R> = said({
  fresh: true,
});

/**
 * Option: every read inside asks the node and keeps nothing, past the memory of its function: the
 * key `cache: false`. It does not wait for the same read on its way, and no read waits for it. The
 * reader that batches still sends the same call of one wave once, whoever asks it.
 *
 * ```text
 * service   none: it sets what the reads inside it are
 * RPC       none of its own; each read inside asks the node
 * ```
 */
export const uncached: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R> = said({
  cache: false,
});
