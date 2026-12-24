/**
 * `Signer.Digests` of a key: what signs 32 bytes signs everything else too, so its four other
 * signatures are made from this one.
 */
import { Context, Effect, Layer } from "effect";
import { toHex } from "../../crypto/signature/hex.ts";
import type { Signature } from "../../crypto/Signature.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type { SignerError } from "../errors.ts";
import { Authorizer, Digests, Sender, Signer } from "../service.ts";
import { authorizing } from "./local.ts";
import type { LocalOptions } from "./nonces.ts";
import { type Authorizations, authorizer, holds, type Signatures, signer } from "./signs.ts";

/** The signatures of what signs any digest. */
export interface OfDigests extends Signatures, Authorizations {
  readonly digest: (digest: Hash.Hash) => Effect.Effect<Signature, SignerError>;
}

/** Those of an account, from how it signs a digest. */
export const ofDigests = (address: Address.Address, digest: OfDigests["digest"]): OfDigests => {
  const signed = (_: unknown, hash: Hash.Hash) => digest(hash);
  return {
    address,
    digest,
    transaction: signed,
    message: signed,
    typedData: signed,
    authorization: signed,
  };
};

const digests = ({ address, digest }: OfDigests): Digests["Service"] => ({
  accounts: Effect.succeed([address]),
  signDigest: (account, hash) =>
    Effect.andThen(holds(address)(account), Effect.map(digest(hash), toHex)),
});

/** Every service of a key but the one that sends. */
export const signing = <E>(
  signatures: Effect.Effect<OfDigests, E>,
): Layer.Layer<Signer | Authorizer | Digests, E> =>
  Layer.effectContext(
    Effect.map(signatures, (signatures) =>
      Context.make(Signer, signer(signatures)).pipe(
        Context.add(Authorizer, authorizer(signatures)),
        Context.add(Digests, digests(signatures)),
      ),
    ),
  );

/** Every service of a key: it signs, and it sends. */
export const sending = <E>(
  signatures: Effect.Effect<OfDigests, E>,
  options?: LocalOptions,
): Layer.Layer<Signer | Sender | Authorizer | Digests, E> =>
  Layer.effectContext(
    Effect.map(signatures, (signatures) => {
      const { signer, sender, authorizer } = authorizing(signatures, options);
      return Context.make(Signer, signer).pipe(
        Context.add(Sender, sender),
        Context.add(Authorizer, authorizer),
        Context.add(Digests, digests(signatures)),
      );
    }),
  );
