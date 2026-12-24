import type * as Call from "../call/Call.ts";
import * as Err from "../contract/Err.ts";
import type { Reverted } from "../signer/Estimate.ts";
import { TxReverted } from "./errors.ts";

/**
 * The revert of a call that was measured and not sent. It is read with the
 * errors of the call that failed, then with those of the others: a call may
 * revert with an error of a contract it calls, which another call declares.
 */
export const reverted = (
  calls: ReadonlyArray<Call.Call<unknown, unknown, unknown>>,
  { call, data }: Reverted,
): TxReverted<unknown> => {
  const errors = Err.of([...calls.slice(call, call + 1), ...calls]);
  return new TxReverted({ call, reason: Err.decode(errors, data ?? "0x"), receipts: [] });
};
