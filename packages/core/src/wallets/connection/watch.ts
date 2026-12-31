/**
 * A token shown in the connected wallet (EIP-747).
 *
 * ```text
 * wallet_watchAsset
 *   true, or nothing at all    the wallet took the request. Whether it shows the token, it does not say
 *   false                      SignerRejected: the token was not added
 *   4001                       SignerRejected
 *   -32002                     what MetaMask says of a token it cannot verify, and of a request that
 *                              is open: its words tell which
 * ```
 */
import { Effect } from "effect";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as WatchAsset from "../../rpc/shapes/wallet/WatchAsset.ts";
import type { SignerError } from "../../signer/errors.ts";
import { SignerRejected } from "../../signer/errors.ts";
import { failure, prompted } from "../../signer/wallet/failures.ts";
import { over } from "../../signer/wallet/link.ts";
import { noted } from "../../signer/wallet/waiting.ts";
import { Connection } from "./service.ts";

const what = "add the token";

/** Of the connected wallet. */
export const watchAsset: (
  asset: WatchAsset.WatchAsset,
) => Effect.Effect<void, SignerRejected | SignerError, Connection> = Effect.fnUntraced(
  function* (asset) {
    const { provider } = yield* Connection.use((connection) => connection.session);
    const taken = yield* over(provider)(Wallet.watchAsset(asset)).pipe(
      // Rabby adds the token and answers nothing: an answer that is not a `false` is no refusal.
      Effect.catchIf(
        (error) => error._tag === "CodecError" && error.on === "result",
        () => Effect.succeed(true),
      ),
      Effect.mapError((error) => prompted(what, error) ?? failure(what)(error)),
      noted(provider, "Watch"),
    );
    if (!taken) return yield* new SignerRejected({ message: `The user refused to ${what}` });
  },
);
