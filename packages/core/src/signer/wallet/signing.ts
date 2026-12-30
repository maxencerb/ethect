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
import type * as Call from "../../call/Call.ts";
import * as Bytes from "../../crypto/bytes.ts";
import { chainId as chainOfTransport } from "../../internal/chainId.ts";
import { unserved } from "../../internal/unserved.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import { SignerError } from "../errors.ts";
import type { Sender, Signer } from "../service.ts";
import { failure, refusal, refusedToSend } from "./failures.ts";
import type { Link, Prompt } from "./link.ts";
import * as Request from "./request.ts";
import * as Signed from "./signed.ts";
import * as TypedData from "./typedData.ts";
import { noted } from "./waiting.ts";

const TRANSACTION = "sign the transaction";

const unknown = (message: string) => new SignerError({ reason: { _tag: "Unknown" }, message });

/** What a wallet signs without sending, for its `Signer`: a message and typed data. */
export const messages = (
  provider: Eip1193.Provider,
  wallet: Link,
  prompt: Prompt,
): Pick<Signer["Service"], "signMessage" | "signTypedData"> => ({
  signMessage: (account, message) =>
    wallet(Wallet.personalSign(message, account)).pipe(
      Effect.mapError(refusal("sign the message")),
      noted(provider, "Sign"),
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
        return chainId === undefined
          ? noted(provider, "Sign")(sign)
          : prompt(account, chainId, "Sign", sign);
      }),
    ),
});

/** Whether a wallet signed the call it was asked. Data may be asked in uppercase. */
const isAsked = ({ to, value, data }: Signed.Called, asked: Call.Encoded): boolean =>
  to === (asked.to ?? "0x") && value === asked.value && data === asked.data.toLowerCase();

/**
 * What a wallet signs without sending, for its `Sender`: a transaction. Its chain and its call are
 * compared with what was asked. Who signed it is not: that takes the curve, in every page.
 */
export const transaction = (wallet: Link, prompt: Prompt): Sender["Service"]["signTransaction"] =>
  Effect.fnUntraced(function* (account, call, fields) {
    const refused = Request.refused(fields);
    if (refused !== undefined) return yield* refused;
    // the chain of the caller's transport is the chain the transaction is for
    const chainId = yield* chainOfTransport;
    const raw = yield* prompt(
      account,
      chainId,
      // its user is shown a payment, whoever sends it
      "Send",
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
    if (signed.call !== undefined && !isAsked(signed.call, call)) {
      return yield* unknown(
        "The wallet signed another call than it was asked: another address, amount or data",
      );
    }
    return { raw, hash: Hash.keccak256(bytes), nonce: signed.nonce, from: account, chainId };
  });
