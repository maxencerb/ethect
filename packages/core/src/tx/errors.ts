import { Data, Predicate, type Schema } from "effect";
import type * as Revert from "../contract/Revert.ts";
import type { RpcError } from "../errors/RpcError.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import { txRevertedOf } from "./schemas.ts";
import type { RevertedSchema, Transactions } from "./Tx.ts";

/** What a revert is called in a sentence: its own message when it has one, its tag otherwise. */
const named = (reason: unknown): string => {
  const message = Predicate.hasProperty(reason, "message") ? reason.message : undefined;
  if (Predicate.isString(message) && message !== "") return message;
  return Predicate.hasProperty(reason, "_tag") ? String(reason._tag) : "an unknown reason";
};

/** A plain revert with no data. */
const saysNothing = (reason: unknown): boolean =>
  Predicate.isTagged(reason, "RevertUnknown") &&
  Predicate.hasProperty(reason, "data") &&
  reason.data === "0x";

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
  readonly outOfGas?: true;
  readonly cause?: RpcError;
}> {
  /** Why, as one of the errors given, or as a plain revert. */
  declare readonly reason: E | Revert.Revert;
  /** Which call, when it is known. */
  declare readonly call?: number;
  /** Empty when nothing was sent. */
  declare readonly receipts: ReadonlyArray<Receipt.Receipt>;
  /**
   * Set when it was mined and used its whole gas limit: it ran out of gas. `reason` is then
   * what the call reverts with when it is run again, which may be nothing. Never set on a chain
   * that charges for the limit, Monad: a receipt there does not say what was used.
   */
  declare readonly outOfGas?: true;
  /**
   * What the node said of a call that failed and did not revert, such as one
   * that ran out of gas. Only a simulation with `eth_simulateV1` has it.
   */
  declare readonly cause?: RpcError;

  constructor(fields: {
    readonly reason: E | Revert.Revert;
    readonly call?: number;
    readonly receipts: ReadonlyArray<Receipt.Receipt>;
    readonly outOfGas?: true;
    readonly cause?: RpcError;
  }) {
    super(fields);
  }

  override get message(): string {
    const call = this.call === undefined ? "A call" : `The call at index ${this.call}`;
    if (this.outOfGas) {
      const again = saysNothing(this.reason) ? "" : ` (run again: ${named(this.reason)})`;
      return `${call} reverted: it ran out of gas, its transaction used its whole limit${again}`;
    }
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
 * A transaction left the mempool, another one took its nonce, or a wallet gave up on a batch.
 * It is no Schema: `Err.schema(Tx.Dropped)` is its Schema, which writes the receipts as a node
 * writes them. `new` checks nothing, and never throws.
 */
export class TxDropped extends Data.TaggedError("TxDropped")<{
  readonly transaction?: Hash.Hash;
  readonly replacedBy?: Hash.Hash;
  /** What was mined before it. */
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
}> {
  override get message(): string {
    if (this.transaction === undefined) return "The wallet gave up on the batch";
    return this.replacedBy === undefined
      ? `The transaction ${this.transaction} left the mempool`
      : `The transaction ${this.transaction} was replaced by ${this.replacedBy}, which took its nonce`;
  }
}

/**
 * Whether a failure of a wait says how it ended: reverted in a block (`TxReverted`), or never
 * to be in one (`TxDropped`). Anything else means nobody could tell: a node or a wallet that
 * did not answer, or a wallet that does not know the batch. What was sent may still be mined,
 * and waiting again can see it.
 */
export const isOutcome = (error: unknown): error is TxReverted<unknown> | TxDropped =>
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
