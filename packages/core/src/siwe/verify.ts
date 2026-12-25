/**
 * The check of a sign-in, rule by rule, the cheapest first:
 *
 * ```text
 * the text             parses                                    or SiweMalformed
 * the signature        is bytes, and not too many                or SiweMalformed
 * domain, scheme, uri  are the expected ones, `https` by default Domain, Scheme, Uri
 * address, chain id    are the expected ones                     Address, Chain
 * statement            is the expected one                       Statement
 * the times            the Clock is between them                 NotYetValid, Expired
 * the signature        a key: recovered here, no request
 *                      a contract: the node is on its chain      Chain
 *                                  and it says yes, one eth_call Signature
 *                                  as it is, when it is deployed
 * the nonce            is taken: once, and by a sign-in that passed every other rule
 *                                                                Nonce
 * ```
 */
import { DateTime, Effect, Result } from "effect";
import * as Message from "../crypto/Message.ts";
import * as Signature from "../crypto/Signature.ts";
import * as Account from "../crypto/signature/account.ts";
import { recoverable } from "../crypto/signature/recoverable.ts";
import { ask } from "../internal/ask.ts";
import { chainId as chainOfTransport } from "../internal/chainId.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import type * as Transport from "../transport/Transport.ts";
import { saysHowToDeploy, withoutDeployment } from "./deployment.ts";
import { SiweMalformed, type SiweNoncesError, SiweRefused } from "./errors.ts";
import { called, parse, quoted } from "./message.ts";
import { Nonces } from "./nonces.ts";
import { isSignature, MAX_SIGNATURE, type Signed } from "./signed.ts";
import type { Expected, Message as SignInMessage } from "./Siwe.ts";

const refuse = (reason: SiweRefused["reason"], message: string) =>
  new SiweRefused({ reason, message });

/** A value as a refusal says it. */
const said = (value: string | number | undefined) =>
  typeof value === "string" ? quoted(value) : (value ?? "none");

/** The first field that is not the expected one. */
const mismatch = (message: SignInMessage, expected: Expected): SiweRefused | undefined => {
  const rules = [
    ["Domain", "domain", message.domain],
    ["Scheme", "scheme", message.scheme ?? "https"],
    ["Uri", "uri", message.uri],
    ["Address", "address", message.address],
    ["Chain", "chainId", message.chainId],
    ["Statement", "statement", message.statement],
  ] as const;
  for (const [tag, field, signed] of rules) {
    const isLeftOut = field !== "domain" && !(field in expected);
    if (isLeftOut && field !== "scheme") continue;
    const wanted = isLeftOut ? "https" : expected[field];
    // A setting that is missing, or a session that is over: a rule never turns itself off.
    if (wanted === undefined) {
      return refuse(
        { _tag: tag },
        `The ${called(field)} to expect is undefined: no message has it`,
      );
    }
    if (signed !== wanted) {
      return refuse(
        { _tag: tag },
        `The ${called(field)} of the message is ${said(signed)}, and ${said(wanted)} is expected`,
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
  const digest = Result.getOrThrow(Message.digest(text)); // a text always has one
  if (Result.isSuccess(recoverable(signature, digest, address))) return true;
  // Its code, and the owners it has, are those of one chain.
  const asked = yield* chainOfTransport;
  if (asked !== chainId) {
    return yield* refuse(
      { _tag: "Chain" },
      `The signature is of no key: if ${address} is a contract, it is one of chain ${chainId}, and the transport is on chain ${asked}`,
    );
  }
  // How to deploy the account (ERC-6492) is a call the sender chose. An account that is there is
  // asked as it is: such a call, run first, could make it the sender's for the length of the check.
  if (saysHowToDeploy(signature) && (yield* ask(getCode(address, "latest"))) !== "0x") {
    const own = withoutDeployment(signature);
    return own !== undefined && (yield* Account.ask(address, digest, own));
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
 *           when it was given for no chain, then one eth_call. Before it, eth_getCode when the
 *           signature says how to deploy the account: one that is there is asked as it is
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
  // The body of a request is `any`: what came may be nothing of what it should.
  const { message: text, signature } = (signed ?? {}) as Signed;
  const message = yield* parse(text);
  if (!isSignature(signature)) {
    return yield* new SiweMalformed({
      field: "signature",
      message: `A signature is 0x and the hex of ${MAX_SIGNATURE} bytes at most`,
    });
  }
  const other = mismatch(message, expected);
  if (other !== undefined) return yield* other;

  const now = yield* DateTime.now;
  const { address, expirationTime, notBefore } = message;
  if (notBefore !== undefined && DateTime.isLessThan(now, notBefore)) {
    return yield* refuse(
      { _tag: "NotYetValid" },
      `The message is valid from ${DateTime.formatIso(notBefore)}`,
    );
  }
  if (expirationTime !== undefined && DateTime.isGreaterThanOrEqualTo(now, expirationTime)) {
    return yield* refuse(
      { _tag: "Expired" },
      `The message expired at ${DateTime.formatIso(expirationTime)}`,
    );
  }

  if (!(yield* isSigned(message, signature))) {
    return yield* refuse(
      { _tag: "Signature" },
      `The signature of this message is not of the key of ${address}, and no contract there, on chain ${message.chainId}, says it is its own`,
    );
  }
  if (!(yield* nonces.take(message.nonce))) {
    return yield* refuse(
      { _tag: "Nonce" },
      "The nonce was used already, is too old, or was never given",
    );
  }
  return message;
});
