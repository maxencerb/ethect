import { Effect, type Layer, type Result } from "effect";
import * as Message from "../../crypto/Message.ts";
import * as Transaction from "../../crypto/Transaction.ts";
import * as TypedData from "../../crypto/TypedData.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { SignerError } from "../errors.ts";
import type { Signer } from "../service.ts";
import { type Account, make } from "./account.ts";
import type { LocalOptions } from "./nonces.ts";

/** What signs a digest for an account: a KMS, an HSM, a key. */
export interface Digests {
  readonly address: Address.Address;
  /** The signature of 32 bytes: `r ‖ s ‖ v` in 65 bytes, or `r ‖ s` in 64. */
  readonly sign: (digest: Hex.Hex) => Effect.Effect<Hex.Hex, SignerError>;
}

/**
 * The account of what signs digests. Each of its three signatures is one
 * digest, signed: of the transaction as bytes, of the message under EIP-191,
 * of the typed data under EIP-712.
 */
export const account = ({ address, sign }: Digests): Account => {
  const signed = (digest: Result.Result<Hash.Hash, { readonly message: string }>) =>
    Effect.fromResult(digest).pipe(
      Effect.mapError((error) => new SignerError({ reason: "Unknown", message: error.message })),
      Effect.flatMap(sign),
    );
  return {
    address,
    signTransaction: (transaction) => signed(Transaction.digest(transaction)),
    signMessage: (message) => signed(Message.digest({ raw: message })),
    signTypedData: (data) => signed(TypedData.digest(data)),
  };
};

/** Anything that signs a digest: a KMS, an HSM. The three signatures are built from it. */
export const fromSign = (signer: Digests, options?: LocalOptions): Layer.Layer<Signer> =>
  make(account(signer), options);
