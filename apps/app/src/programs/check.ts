import { Effect, Option } from "effect";
import { Signature, Transport } from "@ethect/core";
import { type sign, TEXT } from "./sign.ts";

/**
 * Whether the account signed the text. The signature of a key says so by
 * itself, on any network. A smart account is asked, on the network that its
 * wallet is on.
 */
export const check = Effect.fnUntraced(function* (
  signed: Effect.Success<typeof sign>,
) {
  const { address, chainId, signature } = signed;
  const key = yield* Effect.option(Signature.recoverMessage(TEXT, signature));
  if (Option.contains(key, address)) return true;
  return yield* Signature.verifyMessage({ ...signed, message: TEXT }).pipe(
    Transport.on(chainId),
  );
});
