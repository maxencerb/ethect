/**
 * A revert, read. A call may revert with an error of a contract it calls, which another call
 * declares, so the errors of all the calls are tried. Those of the call that reverted come first,
 * when it is known: two contracts may each have their own class for an error of one signature.
 */
import * as Err from "../contract/Err.ts";
import { about } from "../contract/internal/error.ts";
import type { RpcError } from "../errors/RpcError.ts";
import { lone } from "../internal/beside.ts";
import type { Calls, Constructors } from "../internal/calls.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import { TxReverted } from "./errors.ts";

/** What a revert is read with: the calls of one signature, or the errors `Tx.wait` is given. */
export type Source = { readonly calls: Calls } | { readonly errors: Constructors };

/** What is known of a revert: the index of its call, whether it was the only one, and its data. */
export interface Known {
  readonly call?: number | undefined;
  readonly alone?: boolean;
  readonly data?: Hex.Hex | undefined;
}

/** Why a call reverted, as `Tx.Reverted` says it. */
export interface Why {
  /** One of the errors declared, or a plain revert. */
  readonly reason: unknown;
  /** What the node said of a contract behind that failed and did not revert. */
  readonly cause?: RpcError;
  /** It was mined, and ran out of gas. */
  readonly outOfGas?: true;
}

/** The place of the call that reverted, among those of its signature, when it is known. */
export const placeOf = ({ call }: Known, source: Source): number | undefined => {
  if ("errors" in source) {
    return call !== undefined && Number.isInteger(call) && call >= 0 ? call : undefined;
  }
  const at = source.calls.length === 1 ? 0 : call;
  return at !== undefined && at in source.calls ? at : undefined;
};

/** What the revert data is read with: the errors of the call that reverted first. */
export const errorsOf = (known: Known, source: Source): Constructors => {
  if ("errors" in source) return source.errors;
  const at = placeOf(known, source);
  return Err.of(at === undefined ? source.calls : [source.calls[at]!, ...source.calls]);
};

/**
 * The failure of what reverted. Alone in its signature, a call is the one that reverted, whether
 * it is named or not. An index of no call, which a signer may have read from the revert data of
 * someone else's contract, says nothing. The failure names the call that is known.
 */
export const reverted = (
  known: Known,
  source: Source,
  receipts: ReadonlyArray<Receipt.Receipt>,
  { reason, cause, outOfGas }: Why = {
    reason: Err.decode(errorsOf(known, source), known.data ?? "0x"),
  },
): TxReverted<unknown> => {
  const calls = "calls" in source ? source.calls : undefined;
  const call = placeOf(known, source);
  const failure = new TxReverted({
    reason,
    receipts,
    ...(call !== undefined && { call }),
    ...(cause && { cause }),
    ...(outOfGas && { outOfGas }),
  });
  return about(
    lone(failure, calls === undefined ? (known.alone ?? false) : calls.length === 1),
    call === undefined ? undefined : calls?.[call],
  );
};
