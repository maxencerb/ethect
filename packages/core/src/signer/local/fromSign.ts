import { Effect, type Layer } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type { SignerError } from "../errors.ts";
import { both, type Sender, type Signer } from "../service.ts";
import { local } from "./local.ts";
import type { LocalOptions } from "./nonces.ts";
import { recovered, type Signatures } from "./signs.ts";

/** What signs a digest for an account: a KMS, an HSM, a key. */
export interface Digests {
  readonly address: Address.Address;
  /** The signature of 32 bytes: `r ‖ s ‖ v` in 65 bytes, or `r ‖ s` in 64. */
  readonly sign: (digest: Hex.Hex) => Effect.Effect<Hex.Hex, SignerError>;
}

/**
 * The signatures of what signs digests. Each of the three is the digest the
 * service hashed, signed: of the transaction as bytes, of the message under
 * EIP-191, of the typed data under EIP-712. A KMS answers for a key this
 * library never sees, so the answer has to recover the account.
 */
export const signatures = ({ address, sign }: Digests): Signatures => {
  const signed = (_: unknown, digest: Hash.Hash) =>
    Effect.flatMap(sign(digest), (signature) => recovered(address, signature, digest));
  return { address, transaction: signed, message: signed, typedData: signed };
};

/** Layer: anything that signs a digest: a KMS, an HSM. The three signatures are built from it. */
export const fromSign = (signer: Digests, options?: LocalOptions): Layer.Layer<Signer | Sender> =>
  both(Effect.succeed(local(signatures(signer), options)));
