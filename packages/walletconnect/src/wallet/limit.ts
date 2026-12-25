/**
 * The most the wallet pays for a unit of gas: the `Tx.limit` said around it. An app says the rest of
 * its transaction, so no other option around the wallet is read.
 *
 * ```text
 * no limit                             the signer is asked as the app asks
 * the signer picks its fees            it is given the limit: with gas above it, it signs nothing
 * it does not, as a wallet or a Safe   it is not asked: the app is refused, and the log says why
 * ```
 */
import { Effect } from "effect";
import type * as Address from "@ethect/core/Address";
import { Sender } from "@ethect/core/Signer";
import * as Tx from "@ethect/core/Tx";
import { refusing } from "./refusals.ts";

/** The limit for what this account signs now, once its signer said that it keeps one. */
export const limitOf = Effect.fnUntraced(function* (from: Address.Address) {
  const { limit } = yield* Tx.Options;
  if (limit === undefined) return undefined;
  const { picksFees } = yield* Sender;
  if (picksFees !== undefined && (yield* picksFees(from))) return limit;
  return yield* new Tx.Unsupported({
    reason: { _tag: "Signing" },
    message:
      "This signer works as a wallet does: it keeps no `limit` on its fees. Nothing was sent. Use a signer with a key, or no `Tx.limit` around the wallet",
  });
}, Effect.catch(refusing));
