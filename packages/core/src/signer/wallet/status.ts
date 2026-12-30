/**
 * Where a batch stands, as the wallet says: `wallet_getCallsStatus(id)`.
 *
 * | Status                    | Gives                                                 |
 * | ------------------------- | ----------------------------------------------------- |
 * | 100 to 199                | pending                                               |
 * | 200 to 299                | included, with the transaction hashes of its receipts |
 * | 400 to 699, with receipts | reverted, with the hashes                             |
 * | 400 to 699, with none     | none: `SignerError` `UnknownBatch`                    |
 * | any other                 | none: `SignerError` `Unknown`                         |
 * | 5730, unknown id          | none: `SignerError` `UnknownBatch`                    |
 * | -32602, for an id it gave | none: `SignerError` `UnknownBatch`                    |
 * | it has no such method     | none: `SignerError` `UnknownBatch`                    |
 * | a handle of no wallet     | none: `SignerError` `UnknownBatch`                    |
 * | an answer not readable    | none: `SignerError` `Unknown`, with the `CodecError`  |
 * | the id of another batch   | none: `SignerError` `Unknown`                         |
 *
 * EIP-5792 v1's `"PENDING"` and `"CONFIRMED"` are 100 and 200. An answer is
 * read as `CallsStatus.schema` reads it: what it means, whenever that is
 * unambiguous. The `CodecError` of one that is not holds it as it was sent.
 *
 * An answer that names another batch says nothing of this one, whatever its status: its hashes are
 * those of other calls. One that names none is believed, since Ambire's never does as a string.
 *
 * Only the hashes are passed on: the receipts are the node's to give. A wait reads them there
 * before it says that a batch reverted.
 *
 * A wallet that says it gave up on a batch proves nothing. Ambire says 400 of one that was not
 * mined for 30 minutes, and MetaMask 500 of one whose transaction was sped up and mined under
 * another hash. Whoever signed again on such a word would pay twice. A receipt is something else
 * than a word: Uniswap says 400, and not 500, of a batch that was mined and reverted.
 *
 * A wallet answers 5730 when it is not the wallet that took the batch, or when
 * it has forgotten it, and Ambire -32602. One without EIP-5792 (-32601, -32004 or 4200) did not
 * take it either. That says nothing of the batch, which may still be mined: it
 * is no status, and a wait for it fails with `TxLost`.
 */
import { Effect } from "effect";
import type { RpcError } from "../../errors/RpcError.ts";
import { idIn } from "../../internal/quoted.ts";
import { unserved } from "../../internal/unserved.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Method from "../../rpc/Method.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Tx from "../../tx/Tx.ts";
import { SignerError } from "../errors.ts";
import type { Sender } from "../service.ts";
import { failure } from "./failures.ts";
import type { Link } from "./link.ts";
import { KIND } from "./submit.ts";

const unknown = (message: string) => new SignerError({ reason: { _tag: "Unknown" }, message });

/** The wallet has no batch of that id. Nothing is said of the batch itself. */
const unknownBatch = (id: string, why: string, cause?: RpcError) =>
  new SignerError({
    reason: { _tag: "UnknownBatch" },
    message: `The wallet does not know the batch ${idIn(id)}: ${why}. The batch may still be mined: only the wallet that took it can say`,
    ...(cause !== undefined && { cause }),
  });

/** An id as it is compared: hex in one spelling, since a wallet may keep the bytes or the number. */
const spelled = (id: string): string =>
  /^0x[\da-f]*$/i.test(id) ? id.toLowerCase().replace(/^0x0+/, "0x") : id;

/** The transactions of the receipts, each once: a Safe repeats its one receipt for each call. */
const hashesOf = (
  receipts: ReadonlyArray<{ readonly transactionHash: Hash.Hash }>,
): ReadonlyArray<Hash.Hash> => [...new Set(receipts.map((receipt) => receipt.transactionHash))];

/** The wallet gave up on a batch, which is its word and no proof. */
const gaveUp = (id: string, status: number) =>
  new SignerError({
    reason: { _tag: "UnknownBatch" },
    message: `The wallet says it gave up on the batch ${idIn(id)} (status ${status}). Some wallets say so of one that is still on its way`,
  });

/** What a wallet that gives no status answered: it does not know the batch, or could not say. */
const noStatus =
  (id: string) =>
  (error: Method.Error): SignerError => {
    // The id is one the wallet took, in the form the standard asks: refused, it is not known.
    if (
      error._tag === "RpcError" &&
      (error.reason._tag === "UnknownBundleId" || error.reason._tag === "InvalidParams")
    ) {
      return unknownBatch(id, "it is not the wallet that took it, or it has forgotten it", error);
    }
    return error._tag === "RpcError" && unserved(error)
      ? unknownBatch(id, "it has no wallet_getCallsStatus (EIP-5792)", error)
      : failure("say where the calls stand")(error);
  };

/** What a status code says, by its hundred (EIP-5792). */
const standing = (
  id: string,
  status: number,
  hashes: ReadonlyArray<Hash.Hash>,
): Effect.Effect<Tx.Handle.Status, SignerError> => {
  switch (Math.floor(status / 100)) {
    case 1:
      return Effect.succeed({ _tag: "Pending" });
    case 2:
      return Effect.succeed({ _tag: "Included", hashes });
    case 4:
    case 5:
    case 6:
      return hashes.length === 0
        ? Effect.fail(gaveUp(id, status))
        : Effect.succeed({ _tag: "Reverted", hashes });
    default:
      return Effect.fail(
        unknown(`The wallet answered a status that EIP-5792 does not define: ${status}`),
      );
  }
};

export const make =
  (wallet: Link): Sender["Service"]["status"] =>
  (handle) =>
    handle.kind !== KIND
      ? Effect.fail(
          unknownBatch(
            handle.id,
            `a wallet gives handles of the kind "${KIND}", and this one is "${handle.kind}"`,
          ),
        )
      : wallet(Wallet.getCallsStatus(handle.id)).pipe(
          Effect.mapError(noStatus(handle.id)),
          Effect.flatMap(({ id, receipts, status }) =>
            id && spelled(id) !== spelled(handle.id)
              ? Effect.fail(
                  unknown(
                    `The wallet was asked about the batch ${idIn(handle.id)}, and it answered about another one`,
                  ),
                )
              : standing(handle.id, status, hashesOf(receipts)),
          ),
        );
