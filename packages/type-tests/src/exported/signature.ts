/** Signatures, through the entry point: a sign-in as a server checks it. */
import { Effect } from "effect";
import { Address, Hex, Signature } from "@ethect/core";
import { user } from "./given.js";

// an account of the application's own, written in the source
const ADMIN = Address.makeUnsafe("0x849D52316331967b6fF1198e5E32A0eB168D039d");

/** The message the server asked for: the nonce is its own, and is used once. */
const messageFor = (nonce: string) => `Sign in to Example\nNonce: ${nonce}`;

/** A message, a signature, the address that claims it: a boolean. */
export const signIn = (
  request: { readonly address: string; readonly signature: string },
  nonce: string,
) =>
  Effect.gen(function* () {
    // an address that comes from a request is validated where it enters
    const claimed = yield* Address.make(request.address);
    if (!Hex.isHex(request.signature)) return { signedIn: false, admin: false };
    const signedIn = yield* Signature.verifyMessage({
      address: claimed,
      message: messageFor(nonce),
      signature: request.signature,
    });
    return { signedIn, admin: signedIn && Address.equals(claimed, ADMIN) };
  });

/** The same with no node: right for an account that is a key. */
export const signedByKey = (signature: Hex.Hex, nonce: string) =>
  Effect.map(Signature.recoverMessage(messageFor(nonce), signature), (signer) =>
    Address.equals(signer, user),
  );

export const verified = Signature.verify({
  address: user,
  digest: `0x${"5c".repeat(32)}`,
  signature: { r: 1n, s: 1n, yParity: 0 },
});
export const recovered = Signature.recoverResult(`0x${"5c".repeat(32)}`, `0x${"11".repeat(65)}`);
