import type * as Call from "../../call/Call.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import type * as Tx from "../../tx/Tx.ts";

/** The fields a caller set. One left `undefined` is not set: the wallet decides it. */
export const set = (fields: Tx.Fields = {}): Partial<TransactionRequest.TransactionRequest> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

/** A call as a wallet takes it: `to` is left out of a deployment. */
export const call = ({ to, data, value }: Call.Encoded) => ({
  data,
  value,
  ...(to === undefined ? {} : { to }),
});

/**
 * A call as the transaction a wallet is asked for: the sender, the call, and
 * the fields that were set. The wallet estimates everything else.
 */
export const transaction = (
  from: Address.Address,
  encoded: Call.Encoded,
  fields?: Tx.Fields,
): TransactionRequest.TransactionRequest => ({ from, ...call(encoded), ...set(fields) });
