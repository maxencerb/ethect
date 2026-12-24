/**
 * Sending calls as transactions, in four functions: {@link plan} says how many
 * signatures the calls take, {@link submit} asks for one, {@link wait} follows
 * what was submitted into a block, and {@link send} is the three together.
 * {@link receipt} says where one transaction stands now, without waiting, and
 * {@link isOutcome} whether a failed wait said how it ended.
 */
import type { Context, Effect, Schema } from "effect";
import type * as Call from "../call/Call.ts";
import type * as Fn from "../contract/Fn.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { CodecError } from "../errors/CodecError.ts";
import type * as RpcError from "../errors/RpcError.ts";
import type { Constructors } from "../internal/calls.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as AccessList from "../rpc/shapes/chain/AccessList.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";
import type { SignerRejected, SignerError } from "../signer/errors.ts";
import { Broadcast as broadcast } from "../signer/local/broadcast.ts";
import type * as Transport from "../transport/service.ts";
import type { TxDropped, TxPartial, TxReverted, TxUnsupported } from "./errors.ts";
import { schema as pending } from "./json.ts";

export {
  isOutcome,
  TxDropped as Dropped,
  TxPartial as Partial,
  TxReverted as Reverted,
  TxUnsupported as Unsupported,
} from "./errors.ts";
export { fromJson, toJson } from "./json.ts";
export { batch, capabilities, confirmations, fields, from, value } from "./options.ts";
export { plan } from "./plan.ts";
export { preview } from "./simulate/preview.ts";
export { receipt } from "./receipt.ts";
export { send } from "./send.ts";
export { simulate } from "./simulate/simulate.ts";
export { submit } from "./submit.ts";
export { wait } from "./wait.ts";

/** Transaction fields to set, instead of leaving them to the wallet or to an estimate. */
export interface Fields {
  readonly nonce?: number | undefined;
  readonly gas?: bigint | undefined;
  readonly maxFeePerGas?: bigint | undefined;
  readonly maxPriorityFeePerGas?: bigint | undefined;
  readonly gasPrice?: bigint | undefined;
  readonly accessList?: AccessList.AccessList | undefined;
  /** The transaction type. Open: a chain may have its own. */
  readonly type?:
    | "legacy"
    | "eip2930"
    | "eip1559"
    | "eip4844"
    | "eip7702"
    | (string & {})
    | undefined;
}

/** How calls are grouped into signatures. */
export interface PlanOptions {
  /**
   * - `"auto"`: one signature for all the calls when the signer can, one per call otherwise
   * - `"atomic"`: one signature, all or nothing, or a failure
   * - `"never"`: one signature per call
   */
  readonly batch?: "auto" | "atomic" | "never";
  /** The sending account. Default the signer's first. */
  readonly from?: Address.Address;
}

/** What one signature is asked with. */
export interface SubmitOptions {
  readonly from?: Address.Address;
  /** The id given to a wallet batch. Chosen here, it can be asked about after a reload. */
  readonly id?: string;
  /** EIP-5792 capabilities to ask of the wallet. */
  readonly capabilities?: WalletCapabilities.Request;
  /** Fields for every transaction, or one set per call. What is set is not estimated. */
  readonly fields?: Fields | ReadonlyArray<Fields>;
}

/** How long to wait, and what a revert may be. */
export interface WaitOptions<Errors extends Constructors = readonly []> {
  /** How deep the transactions must be. Default `1`: in a block. */
  readonly confirmations?: number | "safe" | "finalized";
  /** The custom errors a revert may be. `Err.of(calls)` gives those of the calls. */
  readonly errors?: Errors;
}

/** What a revert may be, for {@link receipt}: it reads a receipt once, and waits for nothing. */
export interface ReceiptOptions<Errors extends Constructors = readonly []> {
  /** The custom errors a revert may be. `Err.of(calls)` gives those of the calls. */
  readonly errors?: Errors;
}

/** The options of {@link plan}, {@link submit} and {@link wait}, for all three at once. */
export interface SendOptions extends PlanOptions, Omit<SubmitOptions, "id"> {
  readonly confirmations?: number | "safe" | "finalized";
}

/**
 * One thing to sign, as `plan` decided it. An open union: other kinds of step can join it.
 * `E` is the errors its calls declare, `F` what a type of your own in them fails with
 * (`Abi.mapOrFail`).
 */
export type Step<E = unknown, F = never> = Step.Calls<E, F>;
export declare namespace Step {
  /** Calls to sign as one. */
  interface Calls<out E = unknown, out F = never> {
    readonly _tag: "Calls";
    readonly calls: ReadonlyArray<Call.Call<unknown, E, F>>;
    /** Whether the calls succeed or fail as one. */
    readonly atomic: boolean;
    readonly from: Address.Address;
    readonly chainId: number;
  }
}

/**
 * What a signer answered. Plain data: it can be stored, and waited for later.
 * {@link toJson} writes it as text and {@link fromJson} reads it back;
 * {@link pendingSchema} is its schema, for a field of data of one's own.
 */
export type Pending = Transactions | Handle;

/** Transaction hashes: any node knows where they stand. */
export interface Transactions {
  readonly _tag: "Transactions";
  /** One per call, in order. */
  readonly hashes: ReadonlyArray<Hash.Hash>;
  readonly nonces?: ReadonlyArray<number>;
  /**
   * What each transaction went out with, one per hash, in order: its nonce, its
   * gas, its fees, and what else was set. Given back as the `fields` of a
   * submit, with more fees, it sends another one in its place.
   *
   * Only a signer that signs in the program knows them. A wallet says the hash
   * and nothing else: what is not known is absent, never guessed.
   */
  readonly fields?: ReadonlyArray<Fields>;
  readonly from: Address.Address;
  readonly chainId: number;
}

/** An id only the signer can resolve: a wallet batch today, a user operation tomorrow. */
export interface Handle {
  readonly _tag: "Handle";
  readonly kind: "eip5792" | (string & {});
  readonly id: string;
  readonly from: Address.Address;
  readonly chainId: number;
}
export declare namespace Handle {
  /** Where a handle stands, as its signer says. It gives hashes: the receipts are the node's to give. */
  type Status =
    | { readonly _tag: "pending" }
    | { readonly _tag: "included"; readonly hashes: ReadonlyArray<Hash.Hash> }
    | { readonly _tag: "reverted"; readonly hashes: ReadonlyArray<Hash.Hash> }
    | { readonly _tag: "dropped" };
}

/** The type of {@link pendingSchema}, under a name: the types built on it stay short. */
export interface pendingSchema extends Schema.Codec<Pending, pendingSchema.Encoded> {}
export declare namespace pendingSchema {
  /**
   * A {@link Pending} as JSON data: each `bigint` a hex quantity, each address in its
   * EIP-55 form, each count a number. A key set to `undefined` is read as absent.
   */
  type Encoded =
    | {
        readonly _tag: "Transactions";
        readonly hashes: ReadonlyArray<string>;
        readonly nonces?: ReadonlyArray<number> | undefined;
        readonly fields?: ReadonlyArray<Fields> | undefined;
        readonly from: string;
        readonly chainId: number;
      }
    | {
        readonly _tag: "Handle";
        readonly kind: string;
        readonly id: string;
        readonly from: string;
        readonly chainId: number;
      };
  /** What one transaction went out with, as JSON data. */
  interface Fields {
    readonly nonce?: number | undefined;
    readonly gas?: string | undefined;
    readonly maxFeePerGas?: string | undefined;
    readonly maxPriorityFeePerGas?: string | undefined;
    readonly gasPrice?: string | undefined;
    readonly accessList?:
      | ReadonlyArray<{ readonly address: string; readonly storageKeys: ReadonlyArray<string> }>
      | undefined;
    readonly type?: string | undefined;
  }
}

// Read when this module loads: the file that makes it imports nothing that leads back here.
/**
 * The schema of a {@link Pending}: it decodes JSON data to a pending and encodes one to the data
 * {@link toJson} writes as text. For a pending in data a framework keeps, such as the arguments of
 * a command or a message: `Schema.Struct({ pending: Tx.pendingSchema })`.
 *
 * - **Encoding** writes each `bigint` as a hex quantity, each address in its EIP-55 form, and the
 *   nonces and the chain id as numbers. A key set to `undefined` is left out.
 * - **Decoding** reads an address in any case, to the lowercase `Address`, and what
 *   `JSON.stringify` wrote of a pending before one held its fees. A key it does not know is
 *   left out.
 */
export const pendingSchema: pendingSchema = pending;

/** The reason of a revert as its Schema encodes it: under its tag, the fields of a custom error or of a plain revert. */
export interface ReasonEncoded {
  readonly _tag: string;
}

/** A {@link Reverted} as its Schema encodes it. `Schema.toCodecJson` writes each `bigint` in it as a decimal string. */
export interface RevertedEncoded {
  readonly _tag: "TxReverted";
  readonly reason: ReasonEncoded;
  readonly call?: number;
  readonly receipts: ReadonlyArray<(typeof Receipt.schema)["Encoded"]>;
  readonly cause?: RpcError.Encoded;
}

/** The Schema of a {@link Reverted} whose reason is one of `E`, or a plain revert. */
export interface RevertedSchema<E> extends Schema.Codec<TxReverted<E>, RevertedEncoded> {}

/**
 * Everything sending can fail with. `E` is the errors the calls declare, `F` what a type of
 * your own in them fails with (`Abi.mapOrFail`): none for the types of `Abi`.
 */
export type Failure<E, F = never> =
  | SignerRejected
  | TxReverted<E>
  | TxDropped
  | TxUnsupported
  | TxPartial
  | AbiError
  | SignerError
  | Transport.Error
  | F;

/**
 * How signed bytes reach the network. The default is `eth_sendRawTransaction`
 * on the transport. `send` fails as a method of the JSON-RPC layer does, so
 * one written with such a method needs nothing more: the signer reads a
 * `CodecError` as it reads the two others.
 */
export interface Broadcast {
  readonly send: (
    raw: Hex.Hex,
  ) => Effect.Effect<Hash.Hash, Transport.Error | CodecError, Transport.Transport>;
}

// Read when this module loads: the file that makes it imports nothing that leads back here.
/** How signed bytes go out: a reference, whose default sends them with `eth_sendRawTransaction`. */
export const Broadcast: Context.Reference<Broadcast> = broadcast;

/** How calls are simulated. */
export interface SimulateOptions {
  /** The sender of every call. */
  readonly from?: Address.Address;
  readonly block?: BlockId.BlockId;
  readonly stateOverride?: StateOverride.StateOverride;
  /**
   * - `"override"`: one `eth_call`, the sender's code replaced by an executor for its duration.
   *   A sender with code (a contract, an account that delegates) loses it: a call that reaches
   *   back to it reaches the executor, and may revert where the transaction would not
   * - `"simulateV1"`: `eth_simulateV1`. The only one that gives a gas limit per call
   *
   * Default: `"override"` for a sender without code, `"simulateV1"` for a sender with code or
   * a node that refuses the override, and a plain `eth_call` for one call.
   */
  readonly method?: "override" | "simulateV1";
}

/**
 * What simulated calls did. `Unmeasured` is what `gas` is when the node measured nothing:
 * `never` where `"simulateV1"` is named, since every call is then measured.
 */
export interface Simulation<
  C extends ReadonlyArray<Call.Call<any, any, any>>,
  Unmeasured = undefined,
> {
  /** What each call returned, typed by its function. Raw bytes give the bytes returned. */
  readonly results: {
    readonly [I in keyof C]: C[I] extends { readonly data: Fn.Data<infer A, any, any, any> }
      ? A
      : Hex.Hex;
  };
  /** A gas limit for each call as its own transaction, in order. Only from `eth_simulateV1`. */
  readonly gas: { readonly [I in keyof C]: bigint } | Unmeasured;
}

/** How calls are previewed. */
export interface PreviewOptions<Metadata extends boolean = boolean> extends Omit<
  SimulateOptions,
  "method"
> {
  /** Whose balances and approvals are read. Default: the sender. */
  readonly account?: Address.Address;
  /**
   * Tokens to read besides those the calls lead to: one that moves with no event, or one you
   * expect, which then takes no second request.
   */
  readonly tokens?: ReadonlyArray<Address.Address>;
  /** Also reads the `symbol` and the `decimals` of the tokens, in the same request. */
  readonly metadata?: Metadata;
}

/**
 * Something an account holds, and how much of it before the calls and after them: ether, a token
 * or an NFT. `diff` is `after - before`: below zero, the account gives it.
 */
export type Change = Change.Ether | Change.Token | Change.Nft;
export declare namespace Change {
  /** Ether, in wei. The fees of the transactions are not in it. */
  interface Ether {
    readonly _tag: "Ether";
    readonly before: bigint;
    readonly after: bigint;
    readonly diff: bigint;
  }
  /** An ERC-20 token, in its smallest unit. */
  interface Token {
    readonly _tag: "Token";
    readonly token: Address.Address;
    readonly before: bigint;
    readonly after: bigint;
    readonly diff: bigint;
  }
  /** One id of an ERC-721, of which an account holds 0 or 1, or of an ERC-1155. */
  interface Nft {
    readonly _tag: "Nft";
    readonly token: Address.Address;
    readonly id: bigint;
    readonly before: bigint;
    readonly after: bigint;
    readonly diff: bigint;
  }
  /** A token with what its contract says of itself: `undefined` when it does not say. */
  interface DescribedToken extends Token {
    readonly symbol: string | undefined;
    readonly decimals: number | undefined;
  }
  /** An NFT with what its contract says of itself: `undefined` when it does not say. */
  interface DescribedNft extends Nft {
    readonly symbol: string | undefined;
  }
  /** A change read with `metadata: true`. */
  type Described = Ether | DescribedToken | DescribedNft;
}

/**
 * What somebody else may take from the account once the calls are done, and could not before.
 * What the calls use up or take back themselves is no approval.
 */
export type Approval = Approval.Token | Approval.Nft | Approval.All;
export declare namespace Approval {
  /** `spender` may take up to `amount` of an ERC-20 token, in its smallest unit. */
  interface Token {
    readonly _tag: "Token";
    readonly token: Address.Address;
    readonly spender: Address.Address;
    readonly amount: bigint;
  }
  /** `spender` may take one id of an ERC-721. */
  interface Nft {
    readonly _tag: "Nft";
    readonly token: Address.Address;
    readonly spender: Address.Address;
    readonly id: bigint;
  }
  /**
   * `spender` may take all the account has in a contract, what comes later too: every NFT of an
   * ERC-721, every id of an ERC-1155 or an ERC-6909, the balance of an ERC-777.
   */
  interface All {
    readonly _tag: "All";
    readonly token: Address.Address;
    readonly spender: Address.Address;
  }
  /** Of a token, with what its contract says of itself: `undefined` when it does not say. */
  interface DescribedToken extends Token {
    readonly symbol: string | undefined;
    readonly decimals: number | undefined;
  }
  /** Of one NFT, with what its contract says of itself: `undefined` when it does not say. */
  interface DescribedNft extends Nft {
    readonly symbol: string | undefined;
  }
  /** Of all of them, with what the contract says of itself: `undefined` when it does not say. */
  interface DescribedAll extends All {
    readonly symbol: string | undefined;
  }
  /** An approval read with `metadata: true`. */
  type Described = DescribedToken | DescribedNft | DescribedAll;
}

/**
 * What may have changed and could not be read: a balance of `token`, or of its `id`. With a
 * `spender`, what it may take of them.
 */
export interface Unread {
  readonly token: Address.Address;
  readonly id?: bigint;
  readonly spender?: Address.Address;
}

/** What previewed calls did: what each returned, its gas, and what they changed for an account. */
export interface Preview<
  C extends ReadonlyArray<Call.Call<any, any, any>>,
  Metadata extends boolean = false,
> extends Simulation<C, never> {
  /** What the account holds more or less of: ether first. What did not change is not in it. */
  readonly changes: ReadonlyArray<Metadata extends true ? Change.Described : Change>;
  /** What somebody else may take from the account, and could not before the calls. */
  readonly approvals: ReadonlyArray<Metadata extends true ? Approval.Described : Approval>;
  /** What the calls lead to and nobody could read. Say it: the two lists above are not complete. */
  readonly unread: ReadonlyArray<Unread>;
}
