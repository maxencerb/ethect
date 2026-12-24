import { Data, Predicate, type Schema } from "effect";
import type * as Revert from "../contract/Revert.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { Error } from "../transport/service.ts";
import { txRevertedOf } from "./schemas.ts";
import type { RevertedSchema, Transactions } from "./Tx.ts";

/** What a revert is called in a sentence: its own message when it has one, its tag otherwise. */
const named = (reason: unknown): string => {
  const message = Predicate.hasProperty(reason, "message") ? reason.message : undefined;
  if (Predicate.isString(message) && message !== "") return message;
  return Predicate.hasProperty(reason, "_tag") ? String(reason._tag) : "an unknown reason";
};

/** Why running a transaction again gave no sure reason. */
export interface Unsure {
  readonly replay: "inconclusive" | "unanswered";
  /**
   * What else is known: its receipt says it used all its gas, no transaction came before it in its
   * block, or the node no longer has the state of its block.
   */
  readonly hint?: "gas" | "first" | "state";
}

const sentences = ({ replay, hint }: Unsure, likely: unknown): ReadonlyArray<string> => {
  if (replay === "unanswered") {
    return [
      `The node could not run it again both before its block and after it, so ${likely === undefined ? "the reason is not known" : "this is not sure"}`,
      ...(hint === "state" ? ["Ask a node that has the state of older blocks"] : []),
    ];
  }
  if (likely !== undefined) {
    return [
      "Run again before its block and after it, it did not do both times what it did in its block, so this is not sure",
    ];
  }
  return [
    "It does not revert when it is run again",
    ...(hint === "gas" ? ["It used all its gas: give it more"] : []),
    ...(hint === undefined
      ? ["A transaction before it in the block may have changed the outcome"]
      : []),
    "Simulate it before you send it again",
  ];
};

/**
 * A transaction reverted in its block, and nobody can say for sure why. It was run again on the
 * state before its block and on the state after it: a reason is given when both revert alike.
 *
 * - `"inconclusive"`: the two did not do the same, neither reverts, or its receipt says that it did
 *   something else.
 * - `"unanswered"`: the node could not run it both times. It may no longer have that state.
 *
 * It is no Schema: `Err.schema(Tx.Unexplained)` is its Schema, which reads `likely` as a plain
 * revert. `new` checks nothing, and never throws.
 */
export class TxUnexplained extends Data.TaggedError("TxUnexplained")<{
  readonly replay: "inconclusive" | "unanswered";
  /**
   * What it most likely reverted with, read with the errors of the calls: one of them, or a plain
   * revert. None when no run reverts.
   */
  readonly likely?: { readonly _tag: string; readonly message: string };
  readonly message: string;
}> {}

/** A {@link TxUnexplained}, and its sentence: what is likely first. */
export const unexplained = (unsure: Unsure, likely: unknown): TxUnexplained =>
  new TxUnexplained({
    replay: unsure.replay,
    // an error `Err.decode` gave: each has a tag and a message
    ...(likely !== undefined && { likely: likely as NonNullable<TxUnexplained["likely"]> }),
    message: [
      ...(likely === undefined ? [] : [`Most likely: ${named(likely)}`]),
      ...sentences(unsure, likely),
    ].join(". "),
  });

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
  readonly cause?: Error;
}> {
  /** Why, as one of the errors given, as a plain revert, or that it is not sure. */
  declare readonly reason: E | Revert.Revert | TxUnexplained;
  /** Which call, when it is known. */
  declare readonly call?: number;
  /** Empty when nothing was sent. */
  declare readonly receipts: ReadonlyArray<Receipt.Receipt>;
  /**
   * What the node said of a call that failed and did not revert, such as one
   * that ran out of gas, of a revert in words and no data, or why a transaction could not be run
   * again.
   */
  declare readonly cause?: Error;

  constructor(fields: {
    readonly reason: E | Revert.Revert | TxUnexplained;
    readonly call?: number;
    readonly receipts: ReadonlyArray<Receipt.Receipt>;
    readonly cause?: Error;
  }) {
    super(fields);
  }

  override get message(): string {
    const call = this.call === undefined ? "A call" : `The call at index ${this.call}`;
    const who = this.cause?._tag === "TransportError" ? "no answer" : "the node said";
    const said = this.cause === undefined ? "" : ` (${who}: ${this.cause.message})`;
    return `${call} reverted: ${named(this.reason)}${said}`;
  }

  /**
   * The Schema of a revert whose reason is one of these errors, a plain revert or `Tx.Unexplained`: the errors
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
