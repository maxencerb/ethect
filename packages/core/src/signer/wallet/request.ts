import type * as Call from "../../call/Call.ts";
import { blobbed, set } from "../../internal/fields.ts";
import * as Address from "../../primitives/Address.ts";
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
 * A call as the transaction a wallet is asked for: the sender, the chain, the call, and the
 * fields that were set. The wallet estimates everything else.
 *
 * The chain is there for a wallet that moved meanwhile to refuse it. Rabby does. MetaMask,
 * Rainbow and Ambire do not read it, and send on the chain they are on.
 */
export const transaction = (
  from: Address.Address,
  chainId: number,
  encoded: Call.Encoded,
  fields?: Tx.Fields,
): TransactionRequest.TransactionRequest => ({ from, chainId, ...call(encoded), ...set(fields) });

/**
 * What a wallet is not asked: it signs no authorization a page suggests, and may drop one in
 * silence.
 */
export const unauthorized = (delegate?: Address.Address) =>
  new TxUnsupported({
    reason: { _tag: "Signing" },
    message: `A wallet takes no authorization from a program (EIP-7702): it decides itself what its account runs. Sign with a key, or ${
      delegate === Address.zero ? "revoke it in the wallet" : "ask the wallet for an atomic batch"
    }`,
  });

/** Why a wallet is not asked for a transaction with these fields, or `undefined` when it is. */
export const refused = (fields: Tx.Fields = {}): TxUnsupported | undefined => {
  if (fields.authorizationList !== undefined || fields.type === "eip7702") return unauthorized();
  return blobbed(fields)
    ? new TxUnsupported({
        reason: { _tag: "Signing" },
        message: "A wallet takes no blobs from a program (EIP-4844): send them with a key",
      })
    : undefined;
};
