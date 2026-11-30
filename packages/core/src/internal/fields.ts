import type * as TransactionRequest from "../rpc/shapes/execution/TransactionRequest.ts";
import type * as Tx from "../tx/Tx.ts";

/**
 * The transaction fields a caller set, as a transaction request takes them.
 * One left `undefined` is not set: it is left out, for whoever fills the
 * request in to decide.
 */
export const set = (fields: Tx.Fields = {}): Partial<TransactionRequest.TransactionRequest> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
