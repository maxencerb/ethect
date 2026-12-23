/**
 * The check of a sign-in, rule by rule, the cheapest first:
 *
 * ```text
 * the text             parses                                    or SiweMalformed
 * domain, scheme, uri  are the expected ones                     "Domain", "Scheme", "Uri"
 * address, chain id    are the expected ones                     "Address", "Chain"
 * the times            the Clock is between them                 "NotYetValid", "Expired"
 * the signature        a key: recovered here, no request
 *                      a contract: the node is on its chain      "Chain"
 *                                  and it says yes, one eth_call "Signature"
 * the nonce            is taken: once, and by a sign-in that passed every other rule
 *                                                                "Nonce"
 * ```
 */
import { DateTime, Effect, Result } from "effect";
import * as Message from "../crypto/Message.ts";
import * as Signature from "../crypto/Signature.ts";
import { recoverable } from "../crypto/signature/recoverable.ts";
import { chainId as chainOfTransport } from "../internal/chainId.ts";
import type * as Transport from "../transport/Transport.ts";
import { type SiweMalformed, type SiweNoncesError, SiweRefused } from "./errors.ts";
import { parse } from "./message.ts";
import { Nonces } from "./nonces.ts";
import type { Expected, Message as SignInMessage, Signed } from "./Siwe.ts";

const refuse = (reason: SiweRefused["reason"], message: string) =>
  new SiweRefused({ reason, message });

/** The first field that is not the expected one. */
const mismatch = (message: SignInMessage, expected: Expected): SiweRefused | undefined => {
  const rules = [
    ["Domain", "the domain", message.domain, expected.domain],
    ["Scheme", "the scheme", message.scheme ?? "https", expected.scheme],
    ["Uri", "the URI", message.uri, expected.uri],
    ["Address", "the address", message.address, expected.address],
    ["Chain", "the chain", message.chainId, expected.chainId],
  ] as const;
  for (const [reason, what, signed, wanted] of rules) {
    if (wanted !== undefined && signed !== wanted) {
      return refuse(
        reason,
        `The message is signed for ${what} ${signed}, and ${wanted} is expected`,
      );
    }
  }
  return undefined;
};

/** Whether the account signed the text. A contract is asked on the chain the message names. */
const isSigned = Effect.fnUntraced(function* (
  message: SignInMessage,
  signature: Signed["signature"],
) {
  const { address, chainId, text } = message;
  const ofKey = Result.flatMap(Message.digest(text), (digest) =>
    recoverable(signature, digest, address),
  );
  if (Result.isSuccess(ofKey)) return true;
  // Its code, and the owners it has, are those of one chain.
  const asked = yield* chainOfTransport;
  if (asked !== chainId) {
    return yield* refuse(
      "Chain",
      `The signature is of no key: if ${address} is a contract, it is one of chain ${chainId}, and the transport is on chain ${asked}`,
    );
  }
  return yield* Signature.verifyMessage({ address, message: text, signature });
});

/**
 * Checks a sign-in: the message, the signature of the account it names, and the
 * nonce, which it takes. Gives the message, whose `address` is who signed in.
 *
 * The signature is that of a key, of a contract account (ERC-1271) or of one
 * that is not deployed yet (ERC-6492). A nonce is taken last: a sign-in that
 * fails for another reason can be sent again.
 *
 * ```text
 * service   Nonces, Transport
 * RPC       none for the signature of a key. Else eth_chainId, once per transport and only
 *           when it was given for no chain, then one eth_call
 * ```
 */
export const verify: (
  signed: Signed,
  expected: Expected,
) => Effect.Effect<
  SignInMessage,
  SiweMalformed | SiweRefused | SiweNoncesError | Transport.Error,
  Nonces | Transport.Transport
> = Effect.fnUntraced(function* (signed, expected) {
  const nonces = yield* Nonces;
  const message = yield* parse(signed.message);
  const other = mismatch(message, expected);
  if (other !== undefined) return yield* other;

  const now = yield* DateTime.now;
  const { address, expirationTime, notBefore } = message;
  if (notBefore !== undefined && DateTime.isLessThan(now, notBefore)) {
    return yield* refuse(
      "NotYetValid",
      `The message is valid from ${DateTime.formatIso(notBefore)}`,
    );
  }
  if (expirationTime !== undefined && DateTime.isGreaterThanOrEqualTo(now, expirationTime)) {
    return yield* refuse("Expired", `The message expired at ${DateTime.formatIso(expirationTime)}`);
  }

  if (!(yield* isSigned(message, signed.signature))) {
    return yield* refuse("Signature", `The signature is not one of ${address} for this message`);
  }
  if (!(yield* nonces.take(message.nonce))) {
    return yield* refuse("Nonce", "The nonce was used already, is too old, or was never given");
  }
  return message;
});
