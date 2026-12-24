/**
 * A transaction that was signed and not sent, as something to wait for. What a submit from a key
 * says of what it sent is read from the bytes. No request.
 *
 * ```text
 * hashes, nonces, from, chainId    what `Signer.signTransaction` gave beside the bytes
 * fields, calls, contents          what the bytes hold: the gas, the fees, and what it does
 * atomic                           the account calls itself, with data: it runs a batch
 * ```
 *
 * Of bytes that are not read here, such as those of a chain's own type, the last two lines are left
 * out: nothing is guessed.
 */
import { Result } from "effect";
import type * as Call from "../call/Call.ts";
import * as Bytes from "../crypto/bytes.ts";
import * as Rlp from "../crypto/Rlp.ts";
import { typeOfByte } from "../crypto/transaction/layouts.ts";
import { alone, parse } from "../crypto/transaction/parse.ts";
import type * as Transaction from "../crypto/Transaction.ts";
import { contentOf } from "../internal/content.ts";
import { set } from "../internal/fields.ts";
import type * as Hex from "../primitives/Hex.ts";
import type { Signed } from "../signer/Signer.ts";
import type { Transactions } from "./Tx.ts";

/** The transaction bytes hold, whether or not its blobs are beside it. */
const readFrom = (raw: Hex.Hex) => {
  const bytes = Bytes.whole(raw);
  if (bytes === undefined) return undefined;
  const beside =
    typeOfByte(bytes[0] ?? 0) === "eip4844"
      ? Result.getOrUndefined(Rlp.decode(bytes.subarray(1)))
      : undefined;
  const signed = beside === undefined ? undefined : alone(beside);
  return Result.getOrUndefined(parse(signed ?? bytes))?.transaction;
};

/** The call of a transaction, as a submit has it: a deployment is to nobody. */
const callOf = ({ to, data, value }: Transaction.Unsigned): Call.Encoded => ({ to, data, value });

/**
 * Makes a pending of what `Signer.signTransaction` gave: for `Tx.wait` once the bytes are sent, and
 * for `Tx.toJson`. It is what `Tx.submit` gives of the same transaction from a key, so a nonce that
 * something else took ends the wait in a `TxDropped`, and `Tx.speedUp` can send it again. It sends
 * nothing, and never fails.
 *
 * The wait does not send the bytes again when the node forgets them: that is the program's to do.
 */
export const fromSigned = ({ raw, hash, nonce, from, chainId }: Signed): Transactions => {
  const transaction = readFrom(raw);
  return {
    _tag: "Transactions",
    hashes: [hash],
    nonces: [nonce],
    ...(transaction !== undefined && {
      fields: [set(transaction)],
      contents: [contentOf(transaction)],
      calls: [callOf(transaction)],
    }),
    from,
    chainId,
    ...(transaction?.to?.toLowerCase() === from.toLowerCase() &&
      transaction.data !== "0x" && { atomic: true as const }),
  };
};
