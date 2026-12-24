import type * as Call from "../../call/Call.ts";
import { beyond, set } from "../../internal/fields.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";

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

/** Why a wallet is not asked for a transaction with these fields, or `undefined` when it is. */
export const refused = (fields?: Tx.Fields): TxUnsupported | undefined => {
  const type = beyond(fields);
  return type === undefined
    ? undefined
    : new TxUnsupported({
        reason: "signing",
        message: `A wallet is asked for no transaction of type ${type}`,
      });
};
