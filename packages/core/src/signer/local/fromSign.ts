import { Effect, type Layer } from "effect";
import type { Authorizer, Digests, Sender, Signer } from "../service.ts";
import type { DigestAccount } from "../Signer.ts";
import { type OfDigests, ofDigests, sending } from "./digests.ts";
import type { LocalOptions } from "./nonces.ts";
import { recovered } from "./signs.ts";

/**
 * The signatures of what signs digests. Each is a digest, signed: the hash of the transaction,
 * of the message under EIP-191, of the typed data under EIP-712, of the authorization under
 * EIP-7702. A KMS answers for a key this library never sees, so the answer has to recover the
 * account.
 */
export const signatures = ({ address, sign }: DigestAccount): OfDigests =>
  ofDigests(address, (digest) =>
    Effect.flatMap(sign(digest), (signature) => recovered(address, signature, digest)),
  );

/** Layer: anything that signs a digest: a KMS, an HSM. Every other signature is built from it. */
export const fromSign = (
  signer: DigestAccount,
  options?: LocalOptions,
): Layer.Layer<Signer | Sender | Authorizer | Digests> =>
  sending(Effect.succeed(signatures(signer)), options);
