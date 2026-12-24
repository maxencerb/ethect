/**
 * Where a batch stands, as the wallet says: `wallet_getCallsStatus(id)`.
 *
 * | Status                 | Gives                                                  |
 * | ---------------------- | ------------------------------------------------------ |
 * | 100 to 199             | pending                                                |
 * | 200 to 299             | included, with the transaction hashes of its receipts  |
 * | 400 to 499             | dropped                                                |
 * | 500 to 699             | reverted, with the hashes                              |
 * | any other              | none: `SignerError` `"Unknown"`                        |
 * | 5730, unknown id       | none: `SignerError` `"UnknownBatch"`                   |
 * | an answer not readable | none: `SignerError` `"Unknown"`, with the `CodecError` |
 *
 * EIP-5792 v1's `"PENDING"` and `"CONFIRMED"` are 100 and 200. An answer is
 * read as `CallsStatus.schema` reads it: what it means, whenever that is
 * unambiguous. The `CodecError` of one that is not holds it as it was sent.
 *
 * Only the hashes are passed on: the receipts are the node's to give.
 *
 * A wallet answers 5730 when it is not the wallet that took the batch, or when
 * it has forgotten it. That says nothing of the batch, which may still be
 * mined: it is no status, and a wait for it fails without saying it is over.
 */
import { Effect } from "effect";
import type { RpcError } from "../../errors/RpcError.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Tx from "../../tx/Tx.ts";
import { SignerError } from "../errors.ts";
import type { Sender } from "../service.ts";
import { failure } from "./failures.ts";
import type { Link } from "./link.ts";
import { KIND } from "./submit.ts";

const unknown = (message: string) => new SignerError({ reason: "Unknown", message });

/** The wallet has no batch of that id. Nothing is said of the batch itself. */
const unknownBatch = (id: string, cause: RpcError) =>
  new SignerError({
    reason: "UnknownBatch",
    message: `The wallet does not know the batch ${id}: it is not the wallet that took it, or it has forgotten it. The batch may still be mined: only the wallet that took it can say`,
    cause,
  });

/** The transactions of the receipts, each once: a Safe repeats its one receipt for each call. */
const hashesOf = (
  receipts: ReadonlyArray<{ readonly transactionHash: Hash.Hash }>,
): ReadonlyArray<Hash.Hash> => [...new Set(receipts.map((receipt) => receipt.transactionHash))];

/** What a status code says, by its hundred (EIP-5792). */
const standing = (
  status: number,
  hashes: ReadonlyArray<Hash.Hash>,
): Effect.Effect<Tx.Handle.Status, SignerError> => {
  switch (Math.floor(status / 100)) {
    case 1:
      return Effect.succeed({ _tag: "pending" });
    case 2:
      return Effect.succeed({ _tag: "included", hashes });
    case 4:
      return Effect.succeed({ _tag: "dropped" });
    case 5:
    case 6:
      return Effect.succeed({ _tag: "reverted", hashes });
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
          unknown(`A wallet gives handles of the kind "${KIND}", and this one is "${handle.kind}"`),
        )
      : wallet(Wallet.getCallsStatus(handle.id)).pipe(
          Effect.mapError((error) =>
            error._tag === "RpcError" && error.reason._tag === "UnknownBundleId"
              ? unknownBatch(handle.id, error)
              : failure("say where the calls stand")(error),
          ),
          Effect.flatMap(({ receipts, status }) => standing(status, hashesOf(receipts))),
        );
