import { Data, Predicate, type Schema } from "effect";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { RpcError } from "../errors/RpcError.ts";
import type { TransportError } from "../errors/TransportError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { SignerError, SignerRejected } from "../signer/errors.ts";
import { txRevertedOf } from "./schemas.ts";
import type { Pending, RevertedSchema, Transactions } from "./Tx.ts";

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
   * What the node said, when the reason does not hold it: of a call that failed and did not
   * revert, such as one that ran out of gas, or of a revert a wallet gives in words alone.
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

/** What a wait was given, in a sentence. */
const sentAs = (pending: Pending): string =>
  pending._tag === "Handle"
    ? `the batch ${pending.id}`
    : pending.hashes.length === 1
      ? `the transaction ${pending.hashes[0]}`
      : `the ${pending.hashes.length} transactions`;

/** The words of a cause, to go on after them: a wallet ends its own with a period. */
const quoted = (cause: { readonly message: string } | undefined): string =>
  cause === undefined ? "" : `: ${cause.message.replace(/\.+$/, "")}`;

/** Why what was sent was lost, as a sentence. */
const lostBecause = ({ reason, transaction, replacedBy, cause }: TxLost): string => {
  const said = quoted(cause);
  if (reason === "unknownBatch") return `The signer cannot say where the batch stands${said}`;
  if (reason === "unknownTransaction") {
    return cause === undefined
      ? `The node does not know the transaction ${transaction}: it never heard of it, or it forgot it`
      : `The node does not have the transaction ${transaction}, and refuses it${said}`;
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
 * With a key of this program, send it again at its `nonce`: two transactions at one nonce are never
 * both mined.
 *
 * - `"unanswered"`: nobody answered. With a `pending`, wait for it again: it may be in a block.
 *   Without one, a wallet did not say whether it sent a transaction, and knows no id of it.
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
  readonly reason: "unanswered" | "unknownTransaction" | "nonceTaken" | "unknownBatch";
  /**
   * What was waited for: `Tx.wait` takes it again. For a batch the wallet did not answer about, the
   * id it was given. Absent when a hash alone was waited for, and when a wallet did not say whether
   * it sent a transaction.
   */
  readonly pending?: Pending;
  /** Its hash. Absent for a batch, which has none. */
  readonly transaction?: Hash.Hash;
  /** What took its nonce, when that was found and nothing says whether it does the same. */
  readonly replacedBy?: Hash.Hash;
  /**
   * Its nonce, when a local signer sent it and the node has not got it: said by the `pending`, or by
   * the signer when a hash was waited for on its transport. Sending again at it, with `fields: { nonce }`, never pays twice.
   */
  readonly nonce?: number;
  /** The receipts of the others, for a list: all that is in a block. */
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
  /** What was answered instead: by the node, or by the signer. */
  readonly cause?: RpcError | TransportError | SignerError;
}> {
  override get message(): string {
    if (this.reason === "unanswered") {
      const said = quoted(this.cause);
      return this.pending === undefined
        ? `The wallet did not say whether it sent this${said}. Look at its activity before you try again`
        : `Nobody said how ${sentAs(this.pending)} ended${said}. It may be in a block: wait for \`pending\` again before you send again`;
    }
    if (this.nonce !== undefined) {
      return `${lostBecause(this)}. It may still be mined. To send it again and never pay twice, send it at its nonce: fields: { nonce: ${this.nonce} }`;
    }
    const maybe =
      this.reason === "unknownBatch"
        ? "It may have gone through, or still do"
        : "It may still be mined, or have been sped up";
    return `${lostBecause(this)}. ${maybe}: look in the wallet before you sign again`;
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
 * There is no contract at the address of a call, so that call was not sent: it would have
 * succeeded, done nothing, and kept its ether. It is no Schema: `Err.schema(Tx.NoContract)` is
 * its Schema. `new` checks nothing, and never throws.
 */
export class TxNoContract extends Data.TaggedError("TxNoContract")<{
  readonly to: Address.Address;
  /** The chain the call was for, where there is no code at `to`. */
  readonly chainId: number;
  readonly message: string;
}> {}

/**
 * A list was stopped half way: the calls before `failedAt` went out, and that one did not. Wait
 * for `sent`, then send the calls from `failedAt` on.
 *
 * It is no Schema: `Err.schema(Tx.Partial)` is its Schema, which writes what went out as
 * `Tx.pendingSchema` writes a pending. `new` checks nothing, and never throws.
 */
export class TxPartial extends Data.TaggedError("TxPartial")<{
  /** All that went out: it can be waited for. */
  readonly sent: Transactions;
  /** The receipts of those that are in a block already. A key sends several before any is. */
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
  /** The first call that did not go out: its index among the calls given. */
  readonly failedAt: number;
  /** Why it did not, as it would have failed alone. */
  readonly cause:
    | SignerRejected
    | SignerError
    | TxUnsupported
    | TxNoContract
    | TxReverted<unknown>
    | AbiError
    | RpcError
    | TransportError;
}> {
  override get message(): string {
    const calls = this.failedAt === 1 ? "1 call" : `${this.failedAt} calls`;
    return `${calls} went out, and the call at index ${this.failedAt} did not: ${this.cause.message}`;
  }
}

/**
 * The same failure, with other fields. Its cause is read by name: an `Error` keeps it out of the
 * keys it lists.
 */
export const changed = <E extends TxReverted | TxDropped | TxLost>(
  failure: E,
  fields: {
    readonly receipts?: ReadonlyArray<Receipt.Receipt>;
    readonly call?: number;
    readonly pending?: Pending | undefined;
  },
): E => {
  const { cause } = failure as { readonly cause?: unknown };
  const Class = failure.constructor as new (fields: object) => E;
  return new Class({
    ...Object.fromEntries(Object.entries(failure)),
    ...(cause !== undefined && { cause }),
    ...fields,
  });
};
