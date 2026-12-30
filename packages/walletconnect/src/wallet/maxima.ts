/**
 * The most the wallet pays for a unit of gas: the `Tx.maxGasPrice` said around it. An app says the rest of
 * its transaction, so no other option around the wallet is read.
 *
 * ```text
 * none                                 the signer is asked as the app asks
 * the signer picks its fees            it is given that one: with gas above it, it signs nothing
 * it does not, as a wallet or a Safe   it is not asked: the app is refused, and the log says why
 * ```
 */
import { Effect } from "effect";
import type * as Address from "@ethect/core/Address";
import { Sender } from "@ethect/core/Signer";
import * as Tx from "@ethect/core/Tx";
import { refusing } from "./refusals.ts";

/** The maximum for what this account signs now, once its signer said that it holds one. */
export const maxGasPriceOf = Effect.fnUntraced(function* (from: Address.Address) {
  const { maxGasPrice } = yield* Tx.Options;
  if (maxGasPrice === undefined) return undefined;
  const { capsFees } = yield* Sender;
  if (capsFees !== undefined && (yield* capsFees(from))) return maxGasPrice;
  return yield* new Tx.Unsupported({
    reason: { _tag: "Signing" },
    message:
      "This signer works as a wallet does: it holds no `maxGasPrice`. Nothing was sent. Use a signer with a key, or no `Tx.maxGasPrice` around the wallet",
  });
}, Effect.catch(refusing));
