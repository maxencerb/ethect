import { Data, Predicate, type Schema } from "effect";
import type * as Revert from "../contract/Revert.ts";
import type { RpcError } from "../errors/RpcError.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { SignerError } from "../signer/errors.ts";
import { txRevertedOf } from "./schemas.ts";
import type { RevertedSchema, Transactions } from "./Tx.ts";

/** What a revert is called in a sentence: its own message when it has one, its tag otherwise. */
const named = (reason: unknown): string => {
  const message = Predicate.hasProperty(reason, "message") ? reason.message : undefined;
  if (Predicate.isString(message) && message !== "") return message;
  return Predicate.hasProperty(reason, "_tag") ? String(reason._tag) : "an unknown reason";
};

/**
 * A call reverted: on chain, or before anything was sent.
 *
 * It is no Schema. `Err.schema(Tx.Reverted)` is its Schema, which reads every reason as a plain
 * revert: a custom error is known by its class, so it has to be listed, with
 * {@link TxReverted.schema}. `new` checks nothing, and never throws.
 */
export class TxReverted<out E = unknown> extends Data.TaggedError("TxReverted")<{
  readonly reason: unknown;
  readonly call?: number;
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
  readonly cause?: RpcError;
}> {
  /** Why, as one of the errors given, or as a plain revert. */
  declare readonly reason: E | Revert.Revert;
  /** Which call, when it is known. */
  declare readonly call?: number;
  /** Empty when nothing was sent. */
  declare readonly receipts: ReadonlyArray<Receipt.Receipt>;
  /**
   * What the node said of a call that failed and did not revert, such as one
   * that ran out of gas. Only a simulation with `eth_simulateV1` has it.
   */
  declare readonly cause?: RpcError;

  constructor(fields: {
    readonly reason: E | Revert.Revert;
    readonly call?: number;
    readonly receipts: ReadonlyArray<Receipt.Receipt>;
    readonly cause?: RpcError;
  }) {
    super(fields);
  }

  override get message(): string {
    const call = this.call === undefined ? "A call" : `The call at index ${this.call}`;
    const said = this.cause === undefined ? "" : ` (the node said: ${this.cause.message})`;
    return `${call} reverted: ${named(this.reason)}${said}`;
  }

  /**
   * The Schema of a revert whose reason is one of these errors, or a plain revert: the errors
   * are given as Schemas, `Err.schema(EnforcedPause)`, so that sending ships none of the
   * machinery of custom errors. Read back, it is a `Tx.Reverted`, and its reason an instance of
   * its class. A reason the list does not name is written as `Revert.Unknown`, with its revert
   * data.
   */
  static schema<const Errors extends ReadonlyArray<Schema.Top>>(
    errors: Errors,
  ): RevertedSchema<Errors[number]["Type"]> {
    return txRevertedOf(errors) as never;
  }
}

/**
 * What was sent will not be mined, and a chain proves it: another transaction took its nonce, in a
 * block as deep as `confirmations` asks. What `receipts` does not show as a success can be signed
 * again, and is then sent once.
 *
 * - `"replaced"`: what took its nonce does something else.
 * - `"cancelled"`: what took its nonce does nothing: no ether and no data, to the account itself.
 *
 * It is no Schema: `Err.schema(Tx.Dropped)` is its Schema, which writes the receipts as a node
 * writes them. `new` checks nothing, and never throws.
 */
export class TxDropped extends Data.TaggedError("TxDropped")<{
  readonly reason: "replaced" | "cancelled";
  /** Its hash. Absent for a handle, which has none. */
  readonly transaction?: Hash.Hash;
  /** What took its nonce, and is in a block. Absent for a handle. */
  readonly replacedBy?: Hash.Hash;
  /** The receipts of the others, for a list: all that is in a block. */
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
}> {
  override get message(): string {
    if (this.transaction === undefined) {
      return "What was submitted was replaced: something else took its nonce";
    }
    return this.reason === "cancelled"
      ? `The transaction ${this.transaction} was cancelled: ${this.replacedBy} took its nonce, and does nothing`
      : `The transaction ${this.transaction} was replaced by ${this.replacedBy}, which took its nonce`;
  }
}

/** Why what was sent was lost, as a sentence. */
const lostBecause = ({ reason, transaction, replacedBy, sameCalls, cause }: TxLost): string => {
  const said = cause === undefined ? "" : `: ${cause.message}`;
  if (reason === "unknownBatch") return `The signer cannot say where the batch stands${said}`;
  if (reason === "unknownTransaction") {
    return `The node does not know the transaction ${transaction}: it never heard of it, or it forgot it`;
  }
  if (sameCalls === false) {
    return `The nonce of the transaction ${transaction} was taken by ${replacedBy}, which does something else. The wallet may have sent the calls in another transaction`;
  }
  if (replacedBy !== undefined) {
    return `The nonce of the transaction ${transaction} was taken by ${replacedBy}, and nothing says whether that one does the same`;
  }
  return cause === undefined
    ? `The nonce of the transaction ${transaction} is taken, and what took it was not found`
    : `The nonce of the transaction ${transaction} is taken, and the node could not look for what took it. It may no longer have the state of older blocks${said}`;
};

/**
 * Nobody knows how it ended. What was sent may still be mined, or be in a block already under
 * another hash, sped up in the wallet. Signing again may send it twice: look in the wallet first.
 *
 * - `"unknownTransaction"`: the node never heard of the transaction, or forgot it.
 * - `"nonceTaken"`: another transaction took its nonce. Which one is not known, or whether that one
 *   does the same.
 * - `"unknownBatch"`: the signer does not know the batch, gave up on it, or cannot be asked for one.
 *   Or it says that the calls reverted, and the transactions it names are successes.
 *
 * It is no Schema: `Err.schema(Tx.Lost)` is its Schema, which writes the receipts as a node
 * writes them. `new` checks nothing, and never throws.
 */
export class TxLost extends Data.TaggedError("TxLost")<{
  readonly reason: "unknownTransaction" | "nonceTaken" | "unknownBatch";
  /** Its hash. Absent for a batch, which has none. */
  readonly transaction?: Hash.Hash;
  /** What took its nonce, when that was found. */
  readonly replacedBy?: Hash.Hash;
  /**
   * `false` when what took the nonce of a transaction of a batch does something else: the wallet
   * may have sent the calls in another one. Absent when nothing says whether it does the same.
   */
  readonly sameCalls?: false;
  /** The receipts of the others, for a list: all that is in a block. */
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
  /** What the node answered instead of looking, or what the signer said of the batch. */
  readonly cause?: RpcError | SignerError;
}> {
  override get message(): string {
    const why = lostBecause(this);
    if (this.sameCalls === false) return `${why}. Look in the wallet before you sign again`;
    const maybe =
      this.reason === "unknownBatch"
        ? "It may have gone through, or still do"
        : "It may still be mined, or have been sped up";
    return `${why}. ${maybe}: look in the wallet before you sign again`;
  }
}

/**
 * Whether a failure of a wait says how it ended: reverted in a block (`TxReverted`), or never
 * to be in one (`TxDropped`). Then nothing is on its way. Several transactions may have ended each
 * in its own way: sign again only what `receipts` does not show as a success.
 *
 * Anything else is no end. After `TxLost` nobody knows, and the person looks in their wallet.
 * After any other failure nobody answered: waiting again can see it.
 */
export const isOutcome = <E>(error: E): error is E & (TxReverted<unknown> | TxDropped) =>
  Predicate.isTagged(error, "TxReverted") || Predicate.isTagged(error, "TxDropped");

/**
 * The signer cannot do what was asked. It is no Schema: `Err.schema(Tx.Unsupported)` is its
 * Schema. `new` checks nothing, and never throws.
 */
export class TxUnsupported extends Data.TaggedError("TxUnsupported")<{
  readonly reason: "atomic" | "upgradeRejected" | "capability" | "gas" | "signing" | "simulation";
  readonly message: string;
}> {}

/**
 * Some of the calls went out before one was refused. It is no Schema: `Err.schema(Tx.Partial)`
 * is its Schema, which writes what went out as `Tx.pendingSchema` writes a pending. `new`
 * checks nothing, and never throws.
 */
export class TxPartial extends Data.TaggedError("TxPartial")<{
  /** What did go out: it can be waited for. */
  readonly sent: Transactions;
  /** The first call that did not. */
  readonly failedAt: number;
  readonly message: string;
}> {}
