/**
 * A revert, read. A call may revert with an error of a contract it calls, which another call
 * declares, so the errors of all the calls are tried. Those of the call that reverted come first,
 * when it is known: two contracts may each have their own class for an error of one signature.
 */
import * as Err from "../contract/Err.ts";
import { about } from "../contract/internal/error.ts";
import { lone } from "../internal/beside.ts";
import type { Calls, Constructors } from "../internal/calls.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { Error } from "../transport/service.ts";
import { TxReverted, unexplained, type Unsure } from "./errors.ts";
import type { Reverted } from "./Tx.ts";

/**
 * What a revert is read with: the calls of one signature, whose places are known, and errors that
 * any of them may revert with.
 */
export interface Source {
  readonly calls?: Calls | undefined;
  readonly errors?: Constructors | undefined;
}

/** What is known of a revert. */
export interface Known {
  /** The index of its call, and whether it was the only one. */
  readonly call?: number | undefined;
  readonly alone?: boolean;
  readonly data?: Hex.Hex | undefined;
  /**
   * What undid the calls, when none is known to have reverted. `data` is of that, and no call is
   * named.
   */
  readonly undone?: string | undefined;
  /** Why its data is likely and not certain, or why there is none. */
  readonly unsure?: Unsure;
  /** What the node said of a run that failed and did not revert, or why it could not be run. */
  readonly cause?: Error;
}

/** Why a call reverted, as `Tx.Reverted` says it. */
export interface Why {
  /** One of the errors declared, a plain revert, or that it is not sure. */
  readonly reason: unknown;
  /** What the node said of what failed and did not revert, or why it could not be run. */
  readonly cause?: Error;
  /** It was mined, and ran out of gas. */
  readonly outOfGas?: true;
}

/** The place of the call that reverted, among those of its signature, when it is known. */
export const placeOf = ({ call, undone }: Known, { calls }: Source): number | undefined => {
  if (undone !== undefined) return undefined;
  if (calls === undefined) {
    return call !== undefined && Number.isInteger(call) && call >= 0 ? call : undefined;
  }
  const at = calls.length === 1 ? 0 : call;
  return at !== undefined && at in calls ? at : undefined;
};

/** What the revert data is read with: the errors of the call that reverted first. */
export const errorsOf = (known: Known, source: Source): Constructors => {
  const { calls, errors = [] } = source;
  if (calls === undefined) return errors;
  const at = placeOf(known, source);
  return [...Err.of(at === undefined ? calls : [calls[at]!, ...calls]), ...errors];
};

/** Why it reverted, by what is known of it. What is not sure is read too, and said to be likely. */
export const read = (
  errors: Constructors,
  { data, unsure, cause }: Pick<Known, "data" | "unsure" | "cause">,
): Why => ({
  reason:
    unsure === undefined
      ? Err.decode(errors, data ?? "0x")
      : unexplained(unsure, data === undefined ? undefined : Err.decode(errors, data)),
  ...(cause && { cause }),
});

/**
 * The failure of what reverted. Alone in its signature, a call is the one that reverted, whether
 * it is named or not. An index of no call, which a signer may have read from the revert data of
 * someone else's contract, says nothing. The failure names the call that is known.
 */
export const reverted = (
  known: Known,
  source: Source,
  receipts: ReadonlyArray<Receipt.Receipt>,
  { reason, cause, outOfGas }: Why = read(errorsOf(known, source), known),
): Reverted<unknown> => {
  const { calls } = source;
  const call = placeOf(known, source);
  const failure = new TxReverted({
    reason,
    receipts,
    ...(call !== undefined && { call }),
    ...(cause && { cause }),
    ...(outOfGas && { outOfGas }),
    ...(known.undone !== undefined && { undone: known.undone }),
  });
  return about(
    lone(failure, calls === undefined ? (known.alone ?? false) : calls.length === 1),
    call === undefined ? undefined : calls?.[call],
  );
};
