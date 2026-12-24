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
import { TxReverted } from "./errors.ts";

/** What a revert is read with: the calls of one signature, or the errors `Tx.wait` is given. */
export type Source = { readonly calls: Calls } | { readonly errors: Constructors };

/** What is known of a revert: the index of its call, whether it was the only one, and its data. */
export interface Known {
  readonly call?: number | undefined;
  readonly alone?: boolean;
  readonly data?: Hex.Hex | undefined;
}

/**
 * The failure of what reverted. Alone in its signature, a call is the one that reverted, whether
 * it is named or not. An index of no call, which a signer may have read from the revert data of
 * someone else's contract, says nothing. The failure names the call that is known.
 */
export const reverted = (
  { call, alone = false, data = "0x" }: Known,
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
  const reason = Err.decode(errors, data);
  const failure = new TxReverted({ reason, receipts, ...(known && { call: said }) });
  return about(
    lone(failure, calls === undefined ? alone : calls.length === 1),
    known ? calls?.[said] : undefined,
  );
};
