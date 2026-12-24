/**
 * Signing without sending.
 *
 * ```text
 * a message       personal_sign(message, account)
 * typed data      eth_signTypedData_v4(account, the data as JSON text)
 *                 its domain names a chain → the wallet is on that chain first, as for a transaction
 * a transaction   eth_signTransaction({ from, to, data, value, chainId, …the fields set })
 *                 a wallet without the method → TxUnsupported Signing
 * ```
 */
import { Effect } from "effect";
import * as Bytes from "../../crypto/bytes.ts";
import { chainId as chainOfTransport } from "../../internal/chainId.ts";
import { unserved } from "../../internal/unserved.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import { SignerError } from "../errors.ts";
import type { Sender, Signer } from "../service.ts";
import type { Chain } from "./chain.ts";
import { failure, refusal, refusedToSend } from "./failures.ts";
import type { Link } from "./link.ts";
import * as Request from "./request.ts";
import * as Signed from "./signed.ts";
import * as TypedData from "./typedData.ts";

const TRANSACTION = "sign the transaction";

const unknown = (message: string) => new SignerError({ reason: { _tag: "Unknown" }, message });

/** What a wallet signs without sending, for its `Signer`: a message and typed data. */
export const messages = (
  wallet: Link,
  chain: Chain,
): Pick<Signer["Service"], "signMessage" | "signTypedData"> => ({
  signMessage: (account, message) =>
    wallet(Wallet.personalSign(message, account)).pipe(
      Effect.mapError(refusal("sign the message")),
    ),

  signTypedData: (account, data) =>
    Effect.fromResult(TypedData.toJson(data)).pipe(
      Effect.mapError((problem) => unknown(`The typed data cannot be signed: ${problem}`)),
      Effect.flatMap((text) => {
        const sign = wallet(Wallet.signTypedDataV4(account, text)).pipe(
          Effect.mapError(refusal("sign the typed data")),
        );
        // A wallet signs typed data for the chain it is on, and refuses any other.
        const chainId = TypedData.chainOf(data);
        return chainId === undefined ? sign : chain.on(chainId, sign);
      }),
    ),
});

/** What a wallet signs without sending, for its `Sender`: a transaction. */
export const transaction = (wallet: Link, chain: Chain): Sender["Service"]["signTransaction"] =>
  Effect.fnUntraced(function* (account, call, fields) {
    const refused = Request.refused(fields);
    if (refused !== undefined) return yield* refused;
    // the chain of the caller's transport is the chain the transaction is for
    const chainId = yield* chainOfTransport;
    const raw = yield* chain.on(
      chainId,
      wallet(Wallet.signTransaction(Request.transaction(account, chainId, call, fields))).pipe(
        Effect.mapError(
          (error) =>
            refusedToSend(TRANSACTION, error) ??
            (unserved(error)
              ? new TxUnsupported({
                  reason: { _tag: "Signing" },
                  message: `The wallet signs no transaction without sending it: ${error.message}`,
                })
              : failure(TRANSACTION)(error)),
        ),
      ),
    );
    const bytes = Bytes.whole(raw);
    const signed = bytes === undefined ? undefined : Signed.read(bytes);
    if (bytes === undefined || signed === undefined) {
      return yield* unknown("The wallet answered eth_signTransaction with no transaction");
    }
    if (signed === "unsigned") {
      return yield* unknown(
        "The wallet answered eth_signTransaction with a transaction that is not signed",
      );
    }
    if (signed.chainId !== undefined && signed.chainId !== chainId) {
      return yield* new SignerError({
        reason: { _tag: "ChainMismatch" },
        message: `The wallet signed a transaction for chain ${signed.chainId}, and it was asked one for chain ${chainId}`,
      });
    }
    return { raw, hash: Hash.keccak256(bytes), nonce: signed.nonce, from: account, chainId };
  });
