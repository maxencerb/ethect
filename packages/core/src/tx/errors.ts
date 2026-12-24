import { Data, Predicate, type Schema } from "effect";
import { callOf, inWords, unread } from "../contract/internal/asked.ts";
import { inLine } from "../contract/internal/text.ts";
import type * as Revert from "../contract/Revert.ts";
import type { RpcError } from "../errors/RpcError.ts";
import * as Beside from "../internal/beside.ts";
import { callAt } from "../internal/place.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { SignerError } from "../signer/errors.ts";
import type { Error } from "../transport/service.ts";
import { txRevertedOf } from "./schemas.ts";
import type { RevertedSchema, Transactions } from "./Tx.ts";

/** Why a call reverted, in a sentence: the message of the reason when it has one, its tag otherwise. */
const named = (reason: unknown): string => {
  if (Predicate.isTagged(reason, "RevertUnknown")) {
    return ` ${unread((reason as unknown as Revert.Unknown).data)}`;
  }
  const message = Predicate.hasProperty(reason, "message") ? reason.message : undefined;
  if (Predicate.isString(message) && message !== "") return `: ${inLine(message)}`;
  return `: ${Predicate.hasProperty(reason, "_tag") ? String(reason._tag) : "an unknown reason"}`;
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
      ...(likely === undefined ? [] : [`Most likely${named(likely)}`]),
      ...sentences(unsure, likely),
    ].join(". "),
  });

/**
 * Error: a call reverted: on chain, or before anything was sent. Its message names the call where
 * it is known, and `Call.callOf` gives it: from `Tx.send`, `Tx.submit` and `Tx.simulate`. A wallet
 * that runs several calls as one does not say which reverted, and the message names none. A
 * `Tx.wait` is given no call: it says its place alone, when there were several.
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
  readonly cause?: Error;
}> {
  /** Why, as one of the errors given, as a plain revert, or that it is not sure. */
  declare readonly reason: E | Revert.Revert | TxUnexplained;
  /** Which call, when it is known. */
  declare readonly call?: number;
  /** Empty when nothing was sent. */
  declare readonly receipts: ReadonlyArray<Receipt.Receipt>;
  /**
   * Set when it was mined and ran out of gas: run again, it fails with the gas it had, and
   * passes with more. `reason` is then a revert with no data. Or it passes when it is run again,
   * and its receipt says that it used all its gas: `reason` is then a `Tx.Unexplained`.
   */
  declare readonly outOfGas?: true;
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
    readonly outOfGas?: true;
    readonly cause?: Error;
  }) {
    super(fields);
  }

  override get message(): string {
    const call = callOf(this);
    const which =
      call === undefined
        ? Beside.which(this)
        : this.call === undefined || Beside.isLone(this)
          ? inWords(call)
          : `${callAt(this.call)}, ${inWords(call)},`;
    if (this.outOfGas) {
      return `${which} reverted: it ran out of gas. Send it with more: its \`gas\`, or \`Tx.GasMargin\``;
    }
    const who = this.cause?._tag === "TransportError" ? "no answer" : "the node said";
    const said = this.cause === undefined ? "" : ` (${who}: ${inLine(this.cause.message)})`;
    const from = Beside.isNobody(this) ? " (simulated from the zero address: give `from`)" : "";
    return `${which} reverted${named(this.reason)}${said}${from}`;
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
 * Error: what was sent will not be mined, and a chain proves it: another transaction took its nonce, in a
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
  /** What was submitted, when it is a handle. Its signer proved that it will not be mined. */
  readonly handle?: { readonly kind: string; readonly id: string };
  /** The receipts of the others, for a list: all that is in a block. */
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
}> {
  override get message(): string {
    if (this.transaction === undefined) {
      return this.handle === undefined
        ? "What was submitted was replaced: something else took its nonce"
        : `What was submitted (${this.handle.kind} ${this.handle.id}) will not be mined: something else took its nonce, or its time is over`;
    }
    return this.reason === "cancelled"
      ? `The transaction ${this.transaction} was cancelled: ${this.replacedBy} took its nonce, and does nothing`
      : `The transaction ${this.transaction} was replaced by ${this.replacedBy}, which took its nonce`;
  }
}

/** Why what was sent was lost, as a sentence. */
const lostBecause = (lost: TxLost): string => {
  const { reason, transaction, replacedBy, sameCalls, nonce, cause } = lost;
  const said = cause === undefined ? "" : `: ${cause.message}`;
  if (reason === "unknownBatch") return `The signer cannot say where the batch stands${said}`;
  if (reason === "unknownTransaction") {
    // one of a known nonce was signed by a key: it is a transaction's
    const account =
      nonce === undefined
        ? ". A contract account, such as a Safe, can answer a hash that is no transaction's"
        : "";
    return `The node does not know the transaction ${transaction}: it never heard of it, or it forgot it${account}`;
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
 * Error: nobody knows how it ended. What was sent may still be mined, or be in a block already under
 * another hash, sped up in the wallet. Signing again may send it twice: look in the wallet first.
 * With a key of this program, send it again at its `nonce`: two transactions at one nonce are never
 * both mined.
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
   * Its nonce, when a local signer sent it through the same transport and the node forgot it.
   * Sending again at it, with `fields: { nonce }`, never pays twice.
   */
  readonly nonce?: number;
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
    if (this.nonce !== undefined) {
      return `${why}. It may still be mined. To send it again and never pay twice, send it at its nonce: fields: { nonce: ${this.nonce} }`;
    }
    if (this.sameCalls === false) return `${why}. Look in the wallet before you sign again`;
    const maybe =
      this.reason === "unknownBatch"
        ? "It may have gone through, or still do"
        : "It may still be mined, or have been sped up";
    return `${why}. ${maybe}: look in the wallet before you sign again`;
  }
}

/**
 * Tells whether a failure of a wait says how it ended: reverted in a block (`TxReverted`), or never
 * to be in one (`TxDropped`). Then nothing is on its way. Several transactions may have ended each
 * in its own way: sign again only what `receipts` does not show as a success.
 *
 * Anything else is no end. After `TxLost` nobody knows, and the person looks in their wallet.
 * After any other failure nobody answered: waiting again can see it.
 */
export const isOutcome = <E>(error: E): error is E & (TxReverted<unknown> | TxDropped) =>
  Predicate.isTagged(error, "TxReverted") || Predicate.isTagged(error, "TxDropped");

/**
 * Error: the signer cannot do what was asked, and nothing went out. It is no Schema:
 * `Err.schema(Tx.Unsupported)` is its Schema. `new` checks nothing, and never throws.
 *
 * `"atomic"`, `"upgradeRejected"` and `"gas"` say "not together": each call may still go alone,
 * and under `batch: "auto"` `Tx.send` tries that. Any other reason is about a call or its fields,
 * and ends the send.
 */
export class TxUnsupported extends Data.TaggedError("TxUnsupported")<{
  readonly reason:
    | "atomic"
    | "upgradeRejected"
    | "capability"
    | "gas"
    | "signing"
    | "simulation"
    | "creation";
  readonly message: string;
}> {}

/** What a signer says of a deployment it cannot take with other calls, or with a capability. */
export const creation = (): TxUnsupported =>
  new TxUnsupported({
    reason: "creation",
    message:
      "A deployment, a call without `to`, is a transaction of its own: it goes in no batch, and takes no capability. Deploy.deterministic makes it a call like any other",
  });

/**
 * Error: some of the calls went out before one was refused. It is no Schema:
 * `Err.schema(Tx.Partial)` is its Schema, which writes what went out as `Tx.pendingSchema` writes a
 * pending. `new` checks nothing, and never throws.
 */
export class TxPartial extends Data.TaggedError("TxPartial")<{
  /** What did go out: it can be waited for. */
  readonly sent: Transactions;
  /** The first call that did not. */
  readonly failedAt: number;
  readonly message: string;
}> {}
