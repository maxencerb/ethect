/**
 * Where a batch stands, as the wallet says: `wallet_getCallsStatus(id)`.
 *
 * | Status           | Gives                                                 |
 * | ---------------- | ----------------------------------------------------- |
 * | 100 to 199       | pending                                               |
 * | 200 to 299       | included, with the transaction hashes of its receipts |
 * | 400 to 499       | dropped                                               |
 * | 500 to 699       | reverted, with the hashes                             |
 * | 5730, unknown id | dropped                                               |
 *
 * Only the hashes are passed on: the receipts are the node's to give.
 */
import { Effect } from "effect";
import type * as Hash from "../../primitives/Hash.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Tx from "../../tx/Tx.ts";
import { SignerError } from "../errors.ts";
import type { Signer } from "../service.ts";
import { failure } from "./failures.ts";
import type { Link } from "./link.ts";
import { KIND } from "./submit.ts";

const unknown = (message: string) => new SignerError({ reason: "Unknown", message });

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
  (wallet: Link): Signer["Service"]["status"] =>
  (handle) =>
    handle.kind !== KIND
      ? Effect.fail(
          unknown(`A wallet gives handles of the kind "${KIND}", and this one is "${handle.kind}"`),
        )
      : wallet(Wallet.getCallsStatus(handle.id)).pipe(
          Effect.map(({ receipts = [], status }) => ({
            status,
            hashes: receipts.map((receipt) => receipt.transactionHash),
          })),
          // a batch the wallet no longer knows will never be included: as one it gave up on
          Effect.catchReason("RpcError", "UnknownBundleId", () =>
            Effect.succeed({ status: 400, hashes: [] }),
          ),
          Effect.mapError(failure("say where the calls stand")),
          Effect.flatMap(({ hashes, status }) => standing(status, hashes)),
        );
