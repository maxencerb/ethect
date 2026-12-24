/**
 * Sending calls as transactions, in four functions: {@link plan} says how many
 * signatures the calls take, {@link submit} asks for one, {@link wait} follows
 * what was submitted into a block, and {@link send} is the three together.
 * {@link estimate} says what they cost, before anything is sent.
 * {@link speedUp} and {@link cancel} send something in the place of what is not mined yet.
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
import type { TxDropped, TxLost, TxPartial, TxReverted, TxUnsupported } from "./errors.ts";
import { schema as pending } from "./json.ts";

export {
  isOutcome,
  TxDropped as Dropped,
  TxLost as Lost,
  TxPartial as Partial,
  TxReverted as Reverted,
  TxUnsupported as Unsupported,
} from "./errors.ts";
export { estimate } from "./estimate.ts";
export { fromJson, toJson } from "./json.ts";
export { batch, capabilities, confirmations, fields, from, value } from "./options.ts";
export { plan } from "./plan.ts";
export { receipt } from "./receipt.ts";
export { cancel, speedUp } from "./replace.ts";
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

/** Who the cost is for, and what is already decided of the transactions. */
export interface EstimateOptions {
  /** The sender of every call. Default the one of `Tx.from`, else the zero address. */
  readonly from?: Address.Address;
  /** Fields for every transaction, or one set per call. What is set is kept as it is. */
  readonly fields?: Fields | ReadonlyArray<Fields>;
}

/** What calls cost to send, in wei. What they transfer, their `value`, is not in it. */
export interface Cost {
  /** What they cost at the price of the latest block. A label shows this one. */
  readonly fee: bigint;
  /**
   * The most they can cost when they are sent with `fields`: the gas limits at the fee caps.
   * The account has to hold it, beside the `value`.
   */
  readonly maxFee: bigint;
  /**
   * The fields `maxFee` is counted with, one set per call: the gas limit, the fees, and what
   * was set. For the `fields` of a send. A signer with a key uses them as they are. A wallet may
   * show its user other fees, and takes none for several calls as one.
   */
  readonly fields: ReadonlyArray<Fields>;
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

/** What {@link speedUp} and {@link cancel} pay. */
export interface ReplaceOptions {
  /** The most paid for a unit of gas, tip included, in wei. No limit by default. */
  readonly limit?: bigint;
  /**
   * The fees to pay. One that is not given is raised by an eighth. By default both are, and are
   * what the node suggests when that is more.
   */
  readonly fees?: Pick<Fields, "maxFeePerGas" | "maxPriorityFeePerGas" | "gasPrice">;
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
  /** One per call, in order: the last transaction that was sent to make it. */
  readonly hashes: ReadonlyArray<Hash.Hash>;
  /**
   * The others that {@link speedUp} and {@link cancel} sent at the nonce of each, in its place: the
   * same call with lower fees, or a cancellation. One of them all is mined.
   */
  readonly others?: ReadonlyArray<ReadonlyArray<Hash.Hash>>;
  /**
   * The nonce of each, one per hash: the one `eth_getTransactionCount` counts. A signer of a
   * chain whose accounts have other nonces leaves it out.
   *
   * A signer that says it, here or in `fields`, may have sent the transaction where the node does
   * not see it, to a private relay: the silence of the node is then no sign that it was lost.
   */
  readonly nonces?: ReadonlyArray<number>;
  /**
   * What was sent last at each nonce went out with, in order: its nonce, its gas, its fees, and
   * what else was set.
   *
   * Only a signer that signs in the program knows them. A wallet says the hash
   * and nothing else: what is not known is absent, never guessed.
   */
  readonly fields?: ReadonlyArray<Fields>;
  /**
   * What each call does, as one hash, one per call, in order. It tells whether what took the nonce
   * of one does the same, with other fees. Only a signer that signs in the program says it: a
   * person can change a call in their wallet.
   */
  readonly contents?: ReadonlyArray<Hash.Hash>;
  /**
   * What was sent last at each nonce, with the `fields` beside it: what {@link speedUp} sends again.
   * After {@link cancel}, it is the cancellation. Only a signer that signs in the program says it.
   */
  readonly calls?: ReadonlyArray<Call.Encoded>;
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
  /**
   * Where a handle stands, as its signer says. It gives hashes: the receipts are the node's to give.
   *
   * A signer that knows more of a revert than its receipts tell says it. `call` is the index of
   * the call that reverted, among those submitted, from 0. `data` is what that call alone
   * reverted with, without what the code that ran the batch puts around it: `"0x"` for a revert
   * with no data. What is not known is absent. One of the two is needed when the transactions
   * succeeded and the calls did not, as a user operation does: the chain is believed otherwise.
   *
   * `"dropped"` says that the calls will never be made, and that the signer proved it on the
   * chain: something else took the nonce of a user operation, or of a Safe transaction. A signer
   * that only gave up on them fails with `SignerError` `"UnknownBatch"`: they may still be mined.
   */
  type Status =
    | { readonly _tag: "pending" }
    | { readonly _tag: "included"; readonly hashes: ReadonlyArray<Hash.Hash> }
    | {
        readonly _tag: "reverted";
        readonly hashes: ReadonlyArray<Hash.Hash>;
        readonly call?: number;
        readonly data?: Hex.Hex;
      }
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
        readonly others?: ReadonlyArray<ReadonlyArray<string>> | undefined;
        readonly nonces?: ReadonlyArray<number> | undefined;
        readonly fields?: ReadonlyArray<Fields> | undefined;
        readonly contents?: ReadonlyArray<string> | undefined;
        readonly calls?: ReadonlyArray<EncodedCall> | undefined;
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
  /** A call as it was signed, as JSON data. `to` is `null` for one that deploys. */
  interface EncodedCall {
    readonly to: string | null;
    readonly data: string;
    readonly value: string;
  }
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
  | TxLost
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

/** What simulated calls did. */
export interface Simulation<C extends ReadonlyArray<Call.Call<any, any, any>>> {
  /** What each call returned, typed by its function. Raw bytes give the bytes returned. */
  readonly results: {
    readonly [I in keyof C]: C[I] extends { readonly data: Fn.Data<infer A, any, any, any> }
      ? A
      : Hex.Hex;
  };
  /** A gas limit for each call as its own transaction. Only from `eth_simulateV1`. */
  readonly gas: ReadonlyArray<bigint> | undefined;
}
