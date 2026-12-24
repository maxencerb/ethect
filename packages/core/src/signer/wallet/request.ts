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

/** What a wallet is not asked: it signs no authorization a page suggests, and may drop one in silence. */
export const unauthorized = () =>
  new TxUnsupported({
    reason: "signing",
    message:
      "A wallet takes no authorization from a program (EIP-7702): it decides itself what its account runs. Sign with a key, or ask the wallet for an atomic batch",
  });

/** Why a wallet is not asked for a transaction with these fields, or `undefined` when it is. */
export const refused = (fields: Tx.Fields = {}): TxUnsupported | undefined => {
  if (fields.authorizationList !== undefined || fields.type === "eip7702") return unauthorized();
  const type = beyond(fields);
  return type === undefined
    ? undefined
    : new TxUnsupported({
        reason: "signing",
        message: `A wallet is asked for no transaction of type ${type}`,
      });
};
