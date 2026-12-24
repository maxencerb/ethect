/**
 * Provers: what shows that a key accepts a frame transaction (EIP-8141, experimental, as it was
 * at commit `3c628d52` on 2026-12-22).
 *
 * A prover is a value. `privateKey` and `fromSign` make the ones of the keys Ethereum has
 * today. One of another curve is written by hand: a verifier, a key, and a function that signs.
 *
 * What this module exports can change in any release.
 */
import { Effect, type Redacted } from "effect";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type { SignerError, SignerRejected } from "../signer/errors.ts";
import { signatures as ofSign } from "../signer/local/fromSign.ts";
import { signatures as ofKey } from "../signer/local/privateKey.ts";
import { prover } from "./frames/secp256k1.ts";

/** A key, who checks its proofs, and how it makes one. */
export interface Prover {
  /** The contract that checks the proof. */
  readonly verifier: Address.Address;
  /** The key as the verifier reads it, 32 to 64 bytes. */
  readonly key: Hex.Hex;
  /** The bytes a proof takes: known before it is made, and part of what is signed. */
  readonly length: number;
  /** What the verifier may use. Paid whole, used or not. */
  readonly gas: bigint;
  /** How many bytes of the hash of the transaction are signed: 40 for a post-quantum key. */
  readonly hash: 32 | 40;
  readonly prove: (hash: Hex.Hex) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
}

/** The prover of a secp256k1 key, with the address of its account. */
export interface Secp256k1 extends Prover {
  readonly address: Address.Address;
}

/**
 * The prover of a private key, always a `Redacted`: the key is never written anywhere. A value
 * that is not a key fails with `Signer.Error` `"InvalidKey"`.
 */
export const privateKey = (key: Redacted.Redacted<string>): Effect.Effect<Secp256k1, SignerError> =>
  Effect.map(ofKey(key), prover);

/**
 * The prover of anything that signs 32 bytes: a KMS, an HSM. It gives `r ‖ s ‖ v` in 65 bytes,
 * or `r ‖ s` in 64. A signature that is not of `address` fails with `Signer.Error`
 * `"InvalidKey"`, before a node sees it.
 */
export const fromSign = (signer: {
  readonly address: Address.Address;
  readonly sign: (digest: Hex.Hex) => Effect.Effect<Hex.Hex, SignerError>;
}): Secp256k1 => prover(ofSign(signer));
