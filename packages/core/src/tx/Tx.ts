/**
 * Sending calls as transactions, in four functions: {@link plan} says how many
 * steps the calls take, {@link submit} has the signer do one, {@link wait} follows
 * what was submitted into a block, and {@link send} is the three together.
 * {@link estimate} says what they cost, before anything is sent.
 * {@link prepare} gives the whole transaction, for somebody else to sign.
 * {@link speedUp} and {@link cancel} send something in the place of what is not mined yet.
 * {@link sendOnce} sends once under a key, whatever happens to the program.
 * {@link receipt} says where one transaction stands now, without waiting,
 * {@link preconfirmed} what one did in a block that is still being built,
 * {@link isOutcome} whether a failed wait said how it ended, and {@link isUnsent} whether a failed
 * send sent nothing.
 */
import type { Cause, Context, Duration, Effect, Schema } from "effect";
import type { Sidecar } from "../blob/sidecar.ts";
import type * as Call from "../call/Call.ts";
import type * as Fn from "../contract/Fn.ts";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { CodecError } from "../errors/CodecError.ts";
import type * as RpcError from "../errors/RpcError.ts";
import type { Constructors } from "../internal/calls.ts";
import type * as Address from "../primitives/Address.ts";
import type { Unsigned } from "../crypto/Transaction.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as AccessList from "../rpc/shapes/chain/AccessList.ts";
import type * as Authorizations from "../rpc/shapes/chain/Authorization.ts";
import type * as Log from "../rpc/shapes/chain/Log.ts";
import type * as Shape from "../rpc/shapes/chain/Receipt.ts";
import type * as BlockOverride from "../rpc/shapes/execution/BlockOverride.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";
import type { SignerRejected, SignerError } from "../signer/errors.ts";
import type { Signed } from "../signer/Signer.ts";
import { Broadcast as broadcast } from "../signer/local/broadcast.ts";
import { Rule as rule } from "../signer/local/fees.ts";
import { GasMargin as gasMargin } from "../signer/local/gasMargin.ts";
import type * as Transport from "../transport/service.ts";
import {
  type TxDropped,
  type TxLost,
  type TxNoContract,
  type TxPartial,
  TxReverted,
  type TxUnexplained,
  type TxUnsupported,
} from "./errors.ts";
import { schema as pending } from "./json.ts";
import { txRevertedOf } from "./schemas.ts";

export {
  isOutcome,
  TxDropped as Dropped,
  TxLost as Lost,
  TxNoContract as NoContract,
  TxOnceError as OnceError,
  TxPartial as Partial,
  TxUnexplained as Unexplained,
  TxUnsupported as Unsupported,
} from "./errors.ts";
export { estimate } from "./estimate.ts";
export { prepare } from "./prepare.ts";
export { fromJson, id, toJson } from "./json.ts";
export type { Receipt } from "../rpc/shapes/chain/Receipt.ts";
export {
  batch,
  capabilities,
  confirmations,
  delegate,
  fields,
  from,
  maxFee,
  maxGasPrice,
  Options,
  sync,
  timeout,
  value,
} from "./options.ts";
export { plan } from "./plan.ts";
export { preview } from "./simulate/preview.ts";
export { preconfirmed } from "./preconfirmed.ts";
export { receipt } from "./receipt.ts";
export { cancel, speedUp } from "./replace.ts";
export { forget, sendOnce } from "./once.ts";
export { Once } from "./once/service.ts";
export { send } from "./send.ts";
export { fromSigned } from "./signed.ts";
export { simulate } from "./simulate/simulate.ts";
export { simulateBlocks } from "./simulate/simulateBlocks.ts";
export { submit } from "./submit.ts";
export { isUnsent } from "./unsent.ts";
export { wait } from "./wait.ts";

/**
 * Transaction fields to set, instead of leaving them to the wallet or to an estimate.
 *
 * A transaction that `Transaction.parse` read can be given whole, to send a call with its fees and
 * its nonce: these fields are taken, and the call decides where it goes, its value and its data.
 */
export interface Fields {
  /**
   * The nonce of one transaction. As `authorizationList`, `sidecar` and `blobVersionedHashes`, it
   * is refused when it is given once for several: fields are then a list, one set per call.
   */
  readonly nonce?: number | undefined;
  /**
   * The gas limit, sent as it is. Left out, a signer with a key asks for what the node
   * estimates and the margin of {@link GasMargin}, and a wallet for what it decides.
   */
  readonly gas?: bigint | undefined;
  readonly maxFeePerGas?: bigint | undefined;
  readonly maxPriorityFeePerGas?: bigint | undefined;
  readonly gasPrice?: bigint | undefined;
  readonly accessList?: AccessList.AccessList | undefined;
  /**
   * Accounts that take the code of a contract before the call runs, each signed by its account
   * (EIP-7702, `Signer.signAuthorization`). The account that sends goes with `Tx.delegate`
   * instead: it signs for another nonce.
   */
  readonly authorizationList?: Authorizations.List | undefined;
  /**
   * The blobs of the transaction, with what proves them (EIP-4844, `Blob.sidecar`). A signer with
   * a key sends them. A pending does not hold them: they are given again to send another
   * transaction in its place.
   */
  readonly sidecar?: Sidecar | undefined;
  /** The names of the blobs. They come from the sidecar: what is given has to be the same. */
  readonly blobVersionedHashes?: ReadonlyArray<Hash.Hash> | undefined;
  /** What each unit of blob gas may cost. Default twice what the node says it costs now. */
  readonly maxFeePerBlobGas?: bigint | undefined;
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

/** What a send pays at the most. With both, both hold. */
export interface Maxima {
  /**
   * The most to pay for a unit of gas, tip included, in wei. No maximum by default. While gas costs
   * more, nothing is signed: a `Signer.Error` `GasPriceTooHigh`. See {@link maxGasPrice}.
   */
  readonly maxGasPrice?: bigint;
  /**
   * The most that one send takes in fees, in wei, all of its calls together. No maximum by default.
   * What does not fit is not signed: a `Signer.Error` `FeeTooHigh`. See {@link maxFee}.
   */
  readonly maxFee?: bigint;
}

/** Who the cost is for, and what is already decided of the transactions. */
export interface EstimateOptions extends Maxima {
  /**
   * The sender of every call. Default the one of `Tx.from`, else the first account of the signer.
   * With it here, no signer is needed.
   */
  readonly from?: Address.Address | undefined;
  /** Fields for every transaction, or one set per call. What is set is kept as it is. */
  readonly fields?: Fields | ReadonlyArray<Fields>;
  /** The name of `maxGasPrice` before. It is refused: give `maxGasPrice`, or `maxFee`. */
  readonly limit?:
    | "It is `maxGasPrice`, for a unit of gas. `maxFee` is for the whole send"
    | undefined;
}

/** The {@link Fields} an estimate gives for one call: the gas limit is always there. */
export interface EstimatedFields extends Fields {
  readonly gas: bigint;
}

/**
 * The whole of a transaction that is not signed, as `Tx.prepare` gives it: what `Transaction.digest`
 * and `Transaction.serialize` take. The value and fees are in wei, the gas limit in units of gas.
 */
export interface Prepared extends Unsigned {
  readonly nonce: number;
  readonly chainId: number;
  readonly gas: bigint;
}

/**
 * What calls cost to send, in wei. What they transfer, their `value`, is not in it. `F` is one
 * set of fields for one call, and an array of them for an array of calls.
 */
export interface Cost<
  out F extends ReadonlyArray<EstimatedFields> = ReadonlyArray<EstimatedFields>,
> {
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
  readonly fields: F;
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

/**
 * What is done with each transaction once it is signed, and before its bytes leave: a key of the
 * options of {@link send}, {@link submit}, {@link speedUp} and {@link cancel}. A program that saves
 * them here can say after a crash what may have been sent, and send the same bytes again: they are
 * mined once.
 *
 * When it fails, that transaction is not sent, its nonce is free again, and the send fails with the
 * same failure. After others of a list went out, that is a {@link Partial}, which says which.
 *
 * It takes a signer that signs here, one with a key. A wallet sends by itself: the send fails with
 * {@link Unsupported}, reason `Signing`, before anything is asked.
 */
export interface OnSigned<E = never, R = never> {
  readonly onSigned?: (
    signed: Signed,
    of: {
      /** The place of its call in the list that was given: of the first one, for a batch. */
      readonly call: number;
      /**
       * `raise` makes the same call as what waits at that nonce, for more. `cancel` makes none: what
       * {@link cancel} sends, and a {@link speedUp} after it.
       */
      readonly kind: "send" | "raise" | "cancel";
    },
  ) => Effect.Effect<unknown, E, R>;
}

/** What a step is submitted with. */
export interface SubmitOptions extends Maxima {
  readonly from?: Address.Address;
  /** The id given to a wallet batch. Chosen here, it can be asked about after a reload. */
  readonly id?: string;
  /** EIP-5792 capabilities to ask of the wallet. */
  readonly capabilities?: WalletCapabilities.Asked;
  /**
   * Fields for every transaction, or a list with one set per call. What is set is not estimated.
   * A list of another length than the calls is a {@link Unsupported} `Signing`.
   */
  readonly fields?: Fields | ReadonlyArray<Fields>;
  /** The name of `maxGasPrice` before. It is refused: give `maxGasPrice`, or `maxFee`. */
  readonly limit?:
    | "It is `maxGasPrice`, for a unit of gas. `maxFee` is for the whole send"
    | undefined;
  /**
   * How long it may take, a wallet's prompt included. No limit by default. Giving up takes nothing
   * back: the failure says what may have left. See {@link timeout}.
   */
  readonly timeout?: Duration.Input;
}

/**
 * What calls are submitted with: they are planned first. A step of {@link plan} is grouped already.
 */
export interface SubmitCallsOptions extends SubmitOptions, Pick<PlanOptions, "batch"> {}

/** How long to wait, and what a revert may be. */
export interface WaitOptions<
  Errors extends Constructors = readonly [],
  Calls extends Sendable | ReadonlyArray<Sendable> = readonly [],
> {
  /** How deep the transactions must be. Default `1`: in a block of the chain. */
  readonly confirmations?: number | "safe" | "finalized";
  /**
   * The calls that were submitted. A revert is read with the errors they declare, and the failure
   * names the one that reverted, as that of {@link send} does.
   */
  readonly calls?: Calls;
  /** The custom errors a revert may be, where the calls are not at hand. With them, these too. */
  readonly errors?: Errors;
  /**
   * How long to wait. No limit by default. Then it fails with a {@link Lost} `TimedOut`, whose
   * `pending` can be waited for again.
   */
  readonly timeout?: Duration.Input;
}

/** What {@link speedUp} and {@link cancel} pay, and how long they may take. */
export interface ReplaceOptions extends Maxima {
  /** The name of `maxGasPrice` before. It is refused: give `maxGasPrice`, or `maxFee`. */
  readonly limit?:
    | "It is `maxGasPrice`, for a unit of gas. `maxFee` is for the whole send"
    | undefined;
  /**
   * The fees to pay. One left out is raised by an eighth plus one wei. By default both are, and are
   * what the node suggests when that is more, held under `maxGasPrice` and `maxFee`. One given here
   * that is above them fails with a `Signer.Error`, and nothing is signed.
   */
  readonly fees?: Pick<Fields, "maxFeePerGas" | "maxPriorityFeePerGas" | "gasPrice">;
  /**
   * How long it may take. No limit by default. Then it fails with a {@link Lost} `TimedOut`: its
   * `pending` has what was sent before, and what may have left in its place. See {@link timeout}.
   */
  readonly timeout?: Duration.Input;
}

/** What a revert may be, for {@link receipt}: it reads a receipt once, and waits for nothing. */
export interface ReceiptOptions<Errors extends Constructors = readonly []> {
  /** The custom errors a revert may be. `Err.of(calls)` gives those of the calls. */
  readonly errors?: Errors;
}

/** How often {@link preconfirmed} asks. */
export interface PreconfirmedOptions {
  /** The pause between two requests. Default 200 milliseconds. */
  readonly every?: Duration.Input;
}

/**
 * What a transaction did in a block that may still be built, as {@link preconfirmed} gives it. It has
 * no block hash, nor do its logs: there may be no such block. So it is no {@link Receipt}, and nothing
 * that asks for one takes it.
 */
export interface Preconfirmed {
  readonly transactionHash: Hash.Hash;
  /** The number of the block that is being built, or of the one it is in. */
  readonly blockNumber: bigint;
  readonly status: Shape.Status;
  readonly gasUsed: bigint;
  readonly logs: ReadonlyArray<Log.Log>;
}

/** The options of {@link plan}, {@link submit} and {@link wait}, for all three at once. */
export interface SendOptions extends PlanOptions, Omit<SubmitOptions, "id"> {
  readonly confirmations?: number | "safe" | "finalized";
  /**
   * How long the node may hold its answer, to give the receipt with it: {@link sync}. Left out, it
   * answers at once. So it does for `0`, where a program said `Tx.sync()` around this send.
   */
  readonly sync?: Duration.Input;
}

/** The options of a send, but for `sync`: what was sent is written before it is waited for. */
export interface SendOnceOptions<R = never> extends Omit<SendOptions, "sync"> {
  /** What the payment is called in the {@link Once}: an invoice, an order. One key is one payment. */
  readonly key: string;
  /**
   * Run with what was sent once it is under the key, and before the wait: a page shows its hash. Each
   * call that finds it there runs it again, after a reload for one.
   *
   * It is no part of the payment, which is on its way already. So it does not fail: say what a failure
   * of yours is worth, with `Effect.ignore` for one. The wait begins when it ends, and a `timeout`
   * counts it.
   *
   * It is not run while nobody knows that something was sent: a wallet was asked for a batch, and did
   * not answer.
   */
  readonly onSent?: (sent: Pending) => Effect.Effect<unknown, never, R>;
}

/**
 * What a call has no place for: how it is sent, and the names that others give to its fields. Beside
 * `to`, `data` and `value` they would be dropped in silence, and the payment leave from another account
 * or at another price. So each says where it goes. In what has any type, as the answer of a server, a
 * `Tx.Unsupported` says it when the program runs, before anybody is asked.
 */
export interface Misplaced {
  /** Not on a call. It goes in the options: `Tx.send(call, { from })`. */
  readonly from?: "Give it in the options: { from }" | undefined;
  /** Not on a call. It is `from`, in the options: `Tx.send(call, { from })`. */
  readonly account?: "Give `from` in the options: { from }" | undefined;
  /** Not on a call. It is `to`: `{ to, value }`. */
  readonly address?: "The field is `to`" | undefined;
  /** Not on a call. It is `value`, in wei: `{ to, value }`. */
  readonly amount?: "The field is `value`, in wei" | undefined;
  /** Not on a call. It is `data`: `{ to, data, value }`. */
  readonly input?: "The field is `data`" | undefined;
  /** Not on a call. It is the transport's: a call goes to the chain it is given for. */
  readonly chain?: "The transport says the chain: Transport.on(chain)" | undefined;
  /** Not on a call. It is the transport's: a call goes to the chain it is given for. */
  readonly chainId?: "The transport says the chain: Transport.on(chain)" | undefined;
  /** Not on a call. It goes in the `fields` of the options: `Tx.send(call, { fields: { nonce } })`. */
  readonly nonce?: "Give it in the options: { fields: { nonce } }" | undefined;
  /** Not on a call. It goes in the `fields` of the options: `Tx.send(call, { fields: { gas } })`. */
  readonly gas?: "Give it in the options: { fields: { gas } }" | undefined;
  /** Not on a call. It is `gas`, in the `fields` of the options: `Tx.send(call, { fields: { gas } })`. */
  readonly gasLimit?: "Give `gas` in the options: { fields: { gas } }" | undefined;
  /** Not on a call. It goes in the `fields` of the options: `Tx.send(call, { fields: { maxFeePerGas } })`. */
  readonly maxFeePerGas?: "Give it in the options: { fields: { maxFeePerGas } }" | undefined;
  /** Not on a call. It goes in the `fields` of the options: `Tx.send(call, { fields: { maxPriorityFeePerGas } })`. */
  readonly maxPriorityFeePerGas?:
    | "Give it in the options: { fields: { maxPriorityFeePerGas } }"
    | undefined;
  /** Not on a call. It goes in the `fields` of the options: `Tx.send(call, { fields: { gasPrice } })`. */
  readonly gasPrice?: "Give it in the options: { fields: { gasPrice } }" | undefined;
  /** Not on a call. It goes in the `fields` of the options: `Tx.send(call, { fields: { maxFeePerBlobGas } })`. */
  readonly maxFeePerBlobGas?:
    | "Give it in the options: { fields: { maxFeePerBlobGas } }"
    | undefined;
  /** Not on a call. It goes in the `fields` of the options: `Tx.send(call, { fields: { accessList } })`. */
  readonly accessList?: "Give it in the options: { fields: { accessList } }" | undefined;
  /** Not on a call. It goes in the `fields` of the options: `Tx.send(call, { fields: { authorizationList } })`. */
  readonly authorizationList?:
    | "Give it in the options: { fields: { authorizationList } }"
    | undefined;
  /** Not on a call. It goes in the `fields` of the options: `Tx.send(call, { fields: { sidecar } })`. */
  readonly sidecar?: "Give it in the options: { fields: { sidecar } }" | undefined;
  /** Not on a call. It goes in the `fields` of the options: `Tx.send(call, { fields: { blobVersionedHashes } })`. */
  readonly blobVersionedHashes?:
    | "Give it in the options: { fields: { blobVersionedHashes } }"
    | undefined;
  /** Not on a call. It goes in the `fields` of the options: `Tx.send(call, { fields: { type } })`. */
  readonly type?: "Give it in the options: { fields: { type } }" | undefined;
  /** Not on a call. It goes in the options: `Tx.send(call, { fields })`. */
  readonly fields?: "Give it in the options: { fields }" | undefined;
  /** Not on a call. It goes in the options: `Tx.send(call, { batch })`. */
  readonly batch?: "Give it in the options: { batch }" | undefined;
  /** Not on a call. It goes in the options: `Tx.send(call, { confirmations })`. */
  readonly confirmations?: "Give it in the options: { confirmations }" | undefined;
  /** Not on a call. It goes in the options: `Tx.send(call, { timeout })`. */
  readonly timeout?: "Give it in the options: { timeout }" | undefined;
  /** Not on a call. It goes in the options: `Tx.send(call, { maxGasPrice })`. */
  readonly maxGasPrice?: "Give it in the options: { maxGasPrice }" | undefined;
  /** Not on a call. It goes in the options: `Tx.send(call, { maxFee })`. */
  readonly maxFee?: "Give it in the options: { maxFee }" | undefined;
  /** Not on a call. It is `maxGasPrice`, in the options: `Tx.send(call, { maxGasPrice })`. */
  readonly limit?: "Give `maxGasPrice` in the options: { maxGasPrice }" | undefined;
  /** Not on a call. It goes in the options: `Tx.send(call, { sync })`. */
  readonly sync?: "Give it in the options: { sync }" | undefined;
  /** Not on a call. It goes in the options: `Tx.send(call, { capabilities })`. */
  readonly capabilities?: "Give it in the options: { capabilities }" | undefined;
  /** Not on a call. It goes in the options: `Tx.send(call, { onSigned })`. */
  readonly onSigned?: "Give it in the options: { onSigned }" | undefined;
  /** Not on a call. It goes in the options of `Tx.sendOnce`: `Tx.sendOnce(call, { key })`. */
  readonly key?: "Give it in the options of Tx.sendOnce: { key }" | undefined;
  /** Not on a call. It goes in the options of `Tx.sendOnce`: `Tx.sendOnce(call, { key, onSent })`. */
  readonly onSent?: "Give it in the options of Tx.sendOnce: { key, onSent }" | undefined;
}

/**
 * A call that can be sent: a write, a deployment, raw bytes, or ether alone. A call that only reads
 * is an effect, and no effect is one of these.
 */
export type Sendable = (
  | Call.Call<any, any, any>
  // named beside the calls: one whose mutability is a type parameter is a call to send too
  | Call.Write<any, any, any, any>
  | Call.Creation<any, any, any>
) &
  Misplaced & {
    readonly [Effect.TypeId]?: "This call only reads: run it with yield*, or give it to Tx.simulate";
  };

/** A call that can be simulated: one that can be sent, or one that only reads. */
export type Simulatable = Sendable | (Call.Call<any, any, any> & Misplaced);

/** The errors that calls declare, and revert with: those of one call, or of each in a list. */
export type Reverts<Calls> = (Calls extends ReadonlyArray<infer C> ? C : Calls) extends infer U
  ? U extends { readonly data: Fn.Data<any, infer E, any, any> }
    ? E
    : never
  : never;

/** What the types of your own in calls fail with (`Abi.mapOrFail`): none for those of `Abi`. */
export type Fails<Calls> = (Calls extends ReadonlyArray<infer C> ? C : Calls) extends infer U
  ? U extends { readonly data: Fn.Data<any, any, any, infer F> }
    ? F
    : never
  : never;

/**
 * Calls to sign as one, as `plan` decided it. No other kind of step comes unasked: a program may read
 * `calls` with no look at `_tag`. `E` is the errors its calls declare, `F` what a type of your own in
 * them fails with (`Abi.mapOrFail`).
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
 * {@link toJson} writes it as text and {@link fromJson} reads it back,
 * {@link fromSigned} makes one of a transaction that was signed and not sent, and
 * `Tx.Pending` is its schema too, for a field of data of one's own.
 */
export type Pending = Transactions | Handle;

/** Transaction hashes: any node knows where they stand. */
export interface Transactions {
  readonly _tag: "Transactions";
  /**
   * One per call, in order: the last transaction that was sent to make it. One for all the calls
   * when they are {@link atomic}.
   */
  readonly hashes: ReadonlyArray<Hash.Hash>;
  /**
   * The others that {@link speedUp} and {@link cancel} sent at the nonce of each, in its place: the
   * same call with lower fees, or a cancellation. One of them all is mined.
   */
  readonly others?: ReadonlyArray<ReadonlyArray<Hash.Hash>>;
  /**
   * The nonce of each, one per hash: the one `eth_getTransactionCount` counts. A signer of a
   * chain whose accounts have other nonces leaves it out.
   */
  readonly nonces?: ReadonlyArray<number>;
  /**
   * What was sent last at each nonce went out with, in order: its nonce, its gas, its fees, its
   * authorizations, and what else was set.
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
   * What was sent last at each nonce, with the `fields` beside it: what {@link speedUp} sends
   * again. After {@link cancel}, it is the cancellation. Only a signer that signs in the program
   * says it.
   */
  readonly calls?: ReadonlyArray<Call.Encoded>;
  readonly from: Address.Address;
  readonly chainId: number;
  /** One transaction carries all the calls, all or nothing: the account runs them itself. */
  readonly atomic?: true;
}

/** An id only the signer can resolve: a batch of a wallet, the operation of a smart account. */
export interface Handle {
  readonly _tag: "Handle";
  readonly kind: "eip5792" | "erc4337" | (string & {});
  readonly id: string;
  /**
   * The transactions the calls went out in, when the signer said them as it took the calls. Some
   * wallets do. A wait then follows them on the node as well, and is over as soon as they are in a
   * block: a wallet on a phone may not answer until its user opens it.
   *
   * They are not one per call, and in no known order. The wallet may have sent others in their
   * place since, with more fees. Absent when the signer did not say.
   *
   * A signer gives them only when `from` sends the transactions itself: their receipts then decide.
   * The one of a bundler can succeed while the calls failed, so a wait asks the signer instead.
   */
  readonly hashes?: ReadonlyArray<Hash.Hash>;
  readonly from: Address.Address;
  readonly chainId: number;
  /**
   * What was signed, as text that its signer reads: with it, the very same thing is sent again, and
   * runs once. A smart account writes its operation there, for `UserOperation.send`. Keep
   * it as you keep a signed cheque: who has it can send it. They cannot change it. The first one of
   * a key that is upgraded (EIP-7702) also holds the authorization, which can be used alone.
   */
  readonly signed?: string;
}
export declare namespace Handle {
  /**
   * Where a handle stands, as its signer says. It gives hashes, and the wait asks the node for
   * their receipts. A signer that has just read some gives them too, as `receipts`: those are not
   * asked for again, unless the wait is for more blocks on top.
   *
   * A signer that knows more of a revert than its receipts tell says it. `call` is the index of
   * the call that reverted, among those submitted, from 0. `data` is what that call alone
   * reverted with, without what the code that ran the batch puts around it: `"0x"` for a revert
   * with no data. What is not known is absent. One of the two is needed when the transactions
   * succeeded and the calls did not, as a user operation does: the chain is believed otherwise.
   *
   * `undone` is for calls that were undone when none is known to have reverted: what undid them,
   * in a sentence with no period, as when the paymaster of a smart account could not take its due.
   * `data` is then what that reverted with, and `call` is not read.
   *
   * `"Dropped"` says that the calls will never be made, and that the signer proved it on the
   * chain: something else took the nonce of a user operation, or of a Safe transaction, or deployed
   * the account that the operation was to deploy. A signer that only gave up on them fails with
   * `SignerError` `UnknownBatch`: they may still be mined.
   *
   * `replacedBy` is the transaction that took their place. A reorg can undo it, so `Tx.wait` asks
   * the signer again for 15 seconds, and until that transaction is as deep as `confirmations`, with
   * a block on top of its own. A signer that names none, since its proof is no transaction, answers
   * for the depth itself.
   *
   * `logs` says which logs of its transaction are of these calls, for a signer whose calls share
   * a transaction with those of others, as in the bundle of a smart account: from the index
   * `from` among the logs of that transaction, up to and without `to`. `Tx.wait` gives the
   * receipt with those alone.
   */
  type Status =
    | { readonly _tag: "Pending" }
    | {
        readonly _tag: "Included";
        readonly hashes: ReadonlyArray<Hash.Hash>;
        readonly receipts?: ReadonlyArray<Shape.Receipt>;
        readonly logs?: { readonly from: number; readonly to: number };
      }
    | {
        readonly _tag: "Reverted";
        readonly hashes: ReadonlyArray<Hash.Hash>;
        readonly receipts?: ReadonlyArray<Shape.Receipt>;
        readonly call?: number;
        readonly data?: Hex.Hex;
        readonly undone?: string;
        readonly logs?: { readonly from: number; readonly to: number };
      }
    | { readonly _tag: "Dropped"; readonly replacedBy?: Hash.Hash };
}

export declare namespace Pending {
  /** The type of the schema, under a name: the types built on it stay short. */
  interface Codec extends Schema.Codec<Pending, Encoded> {}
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
        readonly atomic?: true | undefined;
      }
    | {
        readonly _tag: "Handle";
        readonly kind: string;
        readonly id: string;
        readonly hashes?: ReadonlyArray<string> | undefined;
        readonly from: string;
        readonly chainId: number;
        readonly signed?: string | undefined;
      };
  /** A signed authorization, as JSON data. */
  interface Authorization {
    readonly chainId: string;
    readonly nonce: string;
    readonly address: string;
    readonly yParity: string;
    readonly r: string;
    readonly s: string;
  }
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
    readonly authorizationList?: ReadonlyArray<Authorization> | undefined;
    readonly blobVersionedHashes?: ReadonlyArray<string> | undefined;
    readonly maxFeePerBlobGas?: string | undefined;
    readonly type?: string | undefined;
  }
}

// Read when this module loads: the file that makes it imports nothing that leads back here.
/**
 * Schema: reads and writes a {@link Pending}: it decodes JSON data to a pending and encodes one to
 * the data {@link toJson} writes as text. For a pending in data a framework keeps, such as the
 * arguments of a command or a message: `Schema.Struct({ pending: Tx.Pending })`.
 *
 * - **Encoding** writes each `bigint` as a hex quantity, each address in its EIP-55 form, and the
 *   nonces and the chain id as numbers. A key set to `undefined` is left out.
 * - **Decoding** reads an address in any case, to the lowercase `Address`, and what
 *   `JSON.stringify` wrote of a pending before one held its fees. A key it does not know is
 *   left out.
 */
export const Pending: Pending.Codec = pending;

/**
 * The reason of a revert as its Schema encodes it: under its tag, the fields of a custom error or
 * of a plain revert.
 */
export interface ReasonEncoded {
  readonly _tag: string;
}

/**
 * A {@link Reverted} as its Schema encodes it. `Schema.toCodecJson` writes each `bigint` in it as a
 * decimal string.
 */
export interface RevertedEncoded {
  readonly _tag: "TxReverted";
  readonly reason: ReasonEncoded;
  readonly call?: number;
  readonly receipts: ReadonlyArray<(typeof Shape.schema)["Encoded"]>;
  readonly outOfGas?: true;
  readonly cause?: RpcError.Encoded | { readonly _tag: "TransportError"; readonly message: string };
}

/** A call that reverted: what `new Tx.Reverted` gives, and `Tx.send` fails with. */
export interface Reverted<out E = unknown> extends Cause.YieldableError {
  readonly _tag: "TxReverted";
  /** Why, as one of the errors given, as a plain revert, or that it is not sure. */
  readonly reason: E | Revert.Revert | TxUnexplained;
  /** Which call, when it is known. */
  readonly call?: number;
  /** Empty when nothing was sent. */
  readonly receipts: ReadonlyArray<Shape.Receipt>;
  /**
   * Set when it was mined and ran out of gas: run again, it fails with the gas it had, and
   * passes with more. `reason` is then a revert with no data. Or it passes when it is run again,
   * and its receipt says that it used all its gas: `reason` is then a `Tx.Unexplained`.
   */
  readonly outOfGas?: true;
  /**
   * Set when the calls were undone and none is known to have reverted: what undid them, in a
   * sentence. The paymaster of a smart account may fail to take its due after the calls. `reason`
   * is then what that reverted with, and `call` is absent. Or an account without code was sent a
   * batch: its receipt is a success, and none of the calls ran.
   */
  readonly undone?: string;
  /**
   * What the node said of a call that failed and did not revert, such as one
   * that ran out of gas, of a revert in words and no data, or why a transaction could not be run
   * again.
   */
  readonly cause?: Transport.Error;
}

/**
 * Error: a call reverted: on chain, or before anything was sent. Its message names the call where
 * it is known, and `Call.callOf` gives it: from `Tx.send`, `Tx.submit` and `Tx.simulate`. A wallet
 * that runs several calls as one does not say which reverted, and the message names none.
 * `Tx.wait` names it when it is given the `calls`, and says its place alone otherwise.
 *
 * It is no Schema. `Err.schema(Tx.Reverted)` is its Schema, which reads every reason as a plain
 * revert: a custom error is known by its class, so it has to be listed, with
 * `Tx.Reverted.schema`. `new` checks nothing, and never throws.
 */
export const Reverted: {
  new <E = unknown>(fields: {
    readonly reason: E | Revert.Revert | TxUnexplained;
    readonly call?: number;
    readonly receipts: ReadonlyArray<Shape.Receipt>;
    readonly outOfGas?: true;
    readonly undone?: string;
    readonly cause?: Transport.Error;
  }): Reverted<E>;
  readonly prototype: Reverted<any>;
  /**
   * The Schema of a revert whose reason is one of these errors, a plain revert or `Tx.Unexplained`:
   * the errors are given as Schemas, `Err.schema(EnforcedPause)`, so that sending ships none of the
   * machinery of custom errors. Read back, it is a `Tx.Reverted`, and its reason an instance of
   * its class. A reason the list does not name is written as `Revert.Unknown`, with its revert
   * data.
   */
  schema<const Errors extends ReadonlyArray<Schema.Top>>(
    errors: Errors,
  ): RevertedSchema<Errors[number]["Type"]>;
  // The Schema is put on the class here: a program that sends and never names this one ships none.
} = Object.assign(TxReverted, {
  schema: (errors: ReadonlyArray<Schema.Top>) => txRevertedOf(errors) as never,
});

/** The Schema of a {@link Reverted} whose reason is one of `E`, or a plain revert. */
export interface RevertedSchema<E> extends Schema.Codec<Reverted<E>, RevertedEncoded> {}

/**
 * Everything sending can fail with. `E` is the errors the calls declare, `F` what a type of
 * your own in them fails with (`Abi.mapOrFail`): none for the types of `Abi`.
 */
export type Failure<E, F = never> =
  | SignerRejected
  | Reverted<E>
  | TxDropped
  | TxLost
  | TxUnsupported
  | TxNoContract
  | TxPartial
  | AbiError
  | SignerError
  | Transport.Error
  | F;

/**
 * How signed bytes reach the network. The default is `eth_sendRawTransaction`
 * on the transport. `send` gives the hash of the transaction, or its receipt when it has it: a
 * `Tx.send` then does not ask for it. It fails as a method of the JSON-RPC layer does, so
 * one written with such a method needs nothing more: the signer reads a
 * `CodecError` as it reads the two others.
 *
 * With a `send` of one's own, a wait sends nothing again. Only what went out with the default is
 * sent once more when the node forgets it: the signer does not know that the node had the rest.
 */
export interface Broadcast {
  readonly send: (
    raw: Hex.Hex,
  ) => Effect.Effect<Hash.Hash | Shape.Receipt, Transport.Error | CodecError, Transport.Transport>;
}

// Read when this module loads: the file that makes it imports nothing that leads back here.
/** Reference: how signed bytes go out. Its default sends them with `eth_sendRawTransaction`. */
export const Broadcast: Context.Reference<Broadcast> = broadcast;

/**
 * Reference: how much more gas a transaction asks for than was measured, as a share of it,
 * `0.2` by default, and `0` for none. What is measured holds for the last block, and the
 * transaction runs in a later one.
 *
 * It is for the signers that sign here, and for {@link estimate} and {@link simulate}, which
 * say what those would send. One plain transfer estimated at 21,000 keeps it.
 * The margin stops at the limit of the block, and at 2^24 unless the estimate is higher or the
 * chain runs the Glamsterdam fork. A `gas` that is set is used as it is.
 */
export const GasMargin: Context.Reference<number> = gasMargin;

/**
 * What a transaction pays for a unit of gas, from the `base` fee of the latest block and the `tip`
 * that the node suggests, all in wei: the most, and the tip in it.
 */
export type Fees = (now: { readonly base: bigint; readonly tip: bigint }) => {
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
};

/**
 * Reference: the rule for the fees of every transaction inside. Its default is twice the base fee
 * and the tip, and the tip of the node.
 *
 * It is for the signers that sign here, for {@link estimate}, and for `Tx.speedUp` and `Tx.cancel`,
 * which pay what it gives when that is more than an eighth above what was sent. A fee that is set
 * wins: a tip that is set takes the place of the one of the node, and of the one of the rule. It is
 * not asked for a `gasPrice`, on a chain with no base fee, nor for the operation of a smart account,
 * which pays what its `Bundler` takes.
 *
 * A send fails with a `Signer.Error`, and nothing is signed, when it gives less than the base fee,
 * `FeeTooLow`, or a tip that is not between 0 and what it gives.
 *
 * ```ts
 * program.pipe(
 *   Effect.provideService(Tx.Fees, ({ base, tip }) => ({
 *     maxFeePerGas: (base * 12n) / 10n + tip,
 *     maxPriorityFeePerGas: tip,
 *   })),
 * )
 * ```
 */
export const Fees: Context.Reference<Fees> = rule;

/**
 * `Options` as they were given, `O`: the parameter of a function whose result depends on what is in
 * them. What is no option is refused, at any depth. A `from` that may be left out is not one that
 * is there: the signer is needed then.
 */
export type Given<Options, O> = Options &
  // of each option that may be given, where one of several is
  (O extends Options
    ? {
        readonly [K in keyof O]: K extends keyof Options
          ? K extends "from" | "method" | "metadata"
            ? O[K]
            : unknown
          : never;
      }
    : O);

/** How calls are simulated. */
export interface SimulateOptions {
  /**
   * The sender of every call. Default the one of `Tx.from`, else the first account of the signer,
   * as for `Tx.send`. With it here, no signer is needed.
   */
  readonly from?: Address.Address | undefined;
  readonly block?: BlockId.BlockId;
  readonly stateOverride?: StateOverride.StateOverride;
  /** Fields of the block to pretend: `{ time }`, in seconds, `{ number }`. */
  readonly blockOverride?: BlockOverride.BlockOverride;
  /**
   * Accounts that take the code of a contract before the calls run, as a transaction that
   * carries this list does (EIP-7702). Several calls are then run with `"simulateV1"`.
   */
  readonly authorizationList?: Authorizations.List;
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
export interface Simulation<C extends ReadonlyArray<unknown>, Unmeasured = undefined> {
  /** What each call returned, typed by its function. Raw bytes give the bytes returned. */
  readonly results: {
    readonly [I in keyof C]: C[I] extends { readonly data: Fn.Data<infer A, any, any, any> }
      ? A
      : Hex.Hex;
  };
  /** A gas limit for each call as its own transaction, in order. Only from `eth_simulateV1`. */
  readonly gas: { readonly [I in keyof C]: bigint } | Unmeasured;
}

/** A block to simulate: its calls, each in a transaction of its own, and what is pretended of it. */
export interface SimulatedBlock {
  readonly calls: ReadonlyArray<Simulatable>;
  /** Fields of the block to pretend: `{ time }`, in seconds, `{ number }`. */
  readonly blockOverride?: BlockOverride.BlockOverride;
  /** State to pretend before its calls run. The blocks after it have it too. */
  readonly stateOverride?: StateOverride.StateOverride;
}

/** How blocks of calls are simulated. The `block` is the one of the chain that they come after. */
export interface SimulateBlocksOptions extends Pick<
  SimulateOptions,
  "from" | "block" | "authorizationList"
> {}

/** How calls are previewed. */
export interface PreviewOptions extends Omit<SimulateOptions, "method"> {
  /** Whose balances and approvals are read. Default: the sender. */
  readonly account?: Address.Address;
  /**
   * Tokens to read besides those the calls lead to: one that moves with no event, or one you
   * expect, which then takes no second request.
   */
  readonly tokens?: ReadonlyArray<Address.Address>;
  /** Also reads the `symbol` and the `decimals` of the tokens, in the same request. */
  readonly metadata?: boolean;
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
  C extends ReadonlyArray<unknown>,
  Metadata extends boolean = false,
> extends Simulation<C, never> {
  /** What the account holds more or less of: ether first. What did not change is not in it. */
  readonly changes: ReadonlyArray<Metadata extends true ? Change.Described : Change>;
  /** What somebody else may take from the account, and could not before the calls. */
  readonly approvals: ReadonlyArray<Metadata extends true ? Approval.Described : Approval>;
  /** What the calls lead to and nobody could read. Say it: the two lists above are not complete. */
  readonly unread: ReadonlyArray<Unread>;
}
