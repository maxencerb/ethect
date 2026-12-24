/**
 * A revert, read. A call may revert with an error of a contract it calls, which another call
 * declares, so the errors of all the calls are tried. Those of the call that reverted come first,
 * when it is known: two contracts may each have their own class for an error of one signature.
 */
import * as Err from "../contract/Err.ts";
import type { Calls, Constructors } from "../internal/calls.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { Error } from "../transport/service.ts";
import { TxReverted, unexplained, type Unsure } from "./errors.ts";

/** What a revert is read with: the calls of one signature, or the errors `Tx.wait` is given. */
export type Source = { readonly calls: Calls } | { readonly errors: Constructors };

/** What is known of a revert. */
export interface Known {
  /** The index of its call. */
  readonly call?: number | undefined;
  readonly data?: Hex.Hex | undefined;
  /** Why its data is likely and not certain, or why there is none. */
  readonly unsure?: Unsure;
  /** What the node said of a run that failed and did not revert, or why it could not be run. */
  readonly cause?: Error;
}

/**
 * The failure of what reverted. Alone in its signature, a call is the one that reverted, whether
 * it is named or not. An index of no call, which a signer may have read from the revert data of
 * someone else's contract, says nothing.
 */
export const reverted = (
  { call, data, unsure, cause }: Known,
  source: Source,
  receipts: ReadonlyArray<Receipt.Receipt>,
): TxReverted<unknown> => {
  const calls = "calls" in source ? source.calls : undefined;
  const said = calls?.length === 1 ? 0 : call;
  const within = calls?.length ?? Number.POSITIVE_INFINITY;
  const known = said !== undefined && Number.isInteger(said) && said >= 0 && said < within;
  const errors =
    "errors" in source
      ? source.errors
      : Err.of(known ? [...source.calls.slice(said, said + 1), ...source.calls] : source.calls);
  return new TxReverted({
    reason:
      unsure === undefined
        ? Err.decode(errors, data ?? "0x")
        : unexplained(unsure, data === undefined ? undefined : Err.decode(errors, data)),
    receipts,
    ...(known && { call: said }),
    ...(cause && { cause }),
  });
};
