import { Data, Predicate, type Schema } from "effect";
import { callOf, inWords, unread } from "../contract/internal/asked.ts";
import { inLine } from "../contract/internal/text.ts";
import type * as Revert from "../contract/Revert.ts";
import type { RpcError } from "../errors/RpcError.ts";
import * as Beside from "../internal/beside.ts";
import { callAt } from "../internal/place.ts";
import type { DepositMissing, DepositUndelivered } from "../op-stack/deposit/errors.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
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
  readonly cause?: RpcError;
}> {
  /** Why, as one of the errors given, or as a plain revert. */
  declare readonly reason: E | Revert.Revert;
  /** Which call, when it is known. */
  declare readonly call?: number;
  /** Empty when nothing was sent. */
  declare readonly receipts: ReadonlyArray<Receipt.Receipt>;
  /**
   * Set when it was mined and ran out of gas: run again, it fails with the gas it had, and
   * passes with more. `reason` is then a revert with no data.
   */
  declare readonly outOfGas?: true;
  /**
   * What the node said of a call that failed and did not revert, such as one
   * that ran out of gas. Only a simulation with `eth_simulateV1` has it, and a
   * deterministic deployment whose constructor failed so, for a contract too large.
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
    const said = this.cause === undefined ? "" : ` (the node said: ${inLine(this.cause.message)})`;
    const from = Beside.isNobody(this) ? " (simulated from the zero address: give `from`)" : "";
    return `${which} reverted${named(this.reason)}${said}${from}`;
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
 * Error: a transaction left the mempool, or another one took its nonce. Or the signer said, of a handle,
 * that nothing of what it names will be in a block.
 * It is no Schema: `Err.schema(Tx.Dropped)` is its Schema, which writes the receipts as a node
 * writes them. `new` checks nothing, and never throws.
 */
export class TxDropped extends Data.TaggedError("TxDropped")<{
  readonly transaction?: Hash.Hash;
  readonly replacedBy?: Hash.Hash;
  /** What was submitted, when it is a handle. */
  readonly handle?: { readonly kind: string; readonly id: string };
  /** What was mined before it. */
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
}> {
  override get message(): string {
    if (this.transaction === undefined) {
      const named = this.handle === undefined ? "" : ` (${this.handle.kind} ${this.handle.id})`;
      return `What was submitted${named} was dropped: nothing of it will be in a block`;
    }
    return this.replacedBy === undefined
      ? `The transaction ${this.transaction} left the mempool, or was never in it: the wallet of a contract account, such as a Safe, can answer a hash that is no transaction's`
      : `The transaction ${this.transaction} was replaced by ${this.replacedBy}, which took its nonce`;
  }
}

/**
 * Tells whether a failure of a wait says how it ended: reverted in a block (`TxReverted`), or never
 * to be in one (`TxDropped`). For a deposit to a chain of the OP Stack, that there is none
 * (`DepositMissing`), or that its token was not given (`DepositUndelivered`). Anything else means
 * nobody could tell: a node or a wallet that did not answer, or a wallet that does not know the
 * batch. What was sent may still be mined, and waiting again can see it.
 */
export const isOutcome = <E>(
  error: E,
): error is E & (TxReverted<unknown> | TxDropped | DepositMissing | DepositUndelivered) =>
  Predicate.isTagged(error, "TxReverted") ||
  Predicate.isTagged(error, "TxDropped") ||
  Predicate.isTagged(error, "DepositMissing") ||
  Predicate.isTagged(error, "DepositUndelivered");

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
