/**
 * The most the wallet pays: the `Tx.maxGasPrice` and the `Tx.maxFee` said around it. An app says the
 * rest of its transaction, so no other option around the wallet is read. A `maxFee` is for each request.
 *
 * ```text
 * none                                 the signer is asked as the app asks
 * the signer picks its fees            it is given them: it signs nothing above them
 * it does not, as a wallet or a Safe   it is not asked: the app is refused, and the log says why
 * ```
 */
import { Effect } from "effect";
import type * as Address from "@ethect/core/Address";
import { Sender } from "@ethect/core/Signer";
import * as Tx from "@ethect/core/Tx";
import { refusing } from "./refusals.ts";

/** The maxima for what this account signs now, once its signer said that it holds them. */
export const maximaOf = Effect.fnUntraced(function* (from: Address.Address) {
  const { maxGasPrice, maxFee } = yield* Tx.Options;
  const maxima: Tx.Maxima = {
    ...(maxGasPrice !== undefined && { maxGasPrice }),
    ...(maxFee !== undefined && { maxFee }),
  };
  const [name] = Object.keys(maxima).reverse();
  if (name === undefined) return maxima;
  const { capsFees } = yield* Sender;
  if (capsFees !== undefined && (yield* capsFees(from))) return maxima;
  return yield* new Tx.Unsupported({
    reason: { _tag: "Signing" },
    message: `This signer works as a wallet does: it holds no \`${name}\`. Nothing was sent. Use a signer with a key, or no \`Tx.${name}\` around the wallet. One of your own says with \`capsFees\` that it holds both maxima`,
  });
}, Effect.catch(refusing));
