import { Effect, type Layer } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type { SignerError } from "../errors.ts";
import type { Authorizer, Digests, Sender, Signer } from "../service.ts";
import { type OfDigests, ofDigests, sending } from "./digests.ts";
import type { LocalOptions } from "./nonces.ts";
import { recovered } from "./signs.ts";

/** What signs a digest for an account: a KMS, an HSM, a key. */
export interface DigestAccount {
  readonly address: Address.Address;
  /** The signature of 32 bytes: `r ‖ s ‖ v` in 65 bytes, or `r ‖ s` in 64. */
  readonly sign: (digest: Hex.Hex) => Effect.Effect<Hex.Hex, SignerError>;
}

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
