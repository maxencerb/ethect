/**
 * Signers whose transactions are frame transactions (EIP-8141, experimental, as it was at
 * commit `3c628d52` on 2026-12-22): a layer to put where the one of `Signer` is. `Tx.send` then
 * sends several calls as one transaction, all or nothing, from an account without code.
 *
 * Its chain has to run EIP-8141. None in production does. What this module exports can change in
 * any release.
 */
import { type Duration, Effect, Layer, type Redacted } from "effect";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type { SignerError } from "../signer/errors.ts";
import { signatures as ofSign } from "../signer/local/fromSign.ts";
import { signatures as ofKey } from "../signer/local/privateKey.ts";
import { type Signatures, signer } from "../signer/local/signs.ts";
import { type Both, both, Sender, type Signer } from "../signer/service.ts";
import type { Gas } from "./Frame.ts";
import { prover } from "./frames/secp256k1.ts";
import { sender } from "./frames/sender.ts";
import type { Prover } from "./Prover.ts";

export interface Options {
  /** How long a transaction may wait for its block. Default: for as long as it takes. */
  readonly expiresIn?: Duration.Input;
}

/** An account of any kind: who proves for it, and what its contract is given to check. */
export interface Account {
  readonly address: Address.Address;
  readonly proofs: ReadonlyArray<Prover>;
  /** The frame that asks it to accept. An account with code of its own needs its `gas`. */
  readonly verify?: { readonly data?: Hex.Hex; readonly gas?: Gas };
}

/** Both services of an account without code: its key signs messages, and proves transactions. */
const local = (signatures: Signatures, options: Options | undefined): Both => ({
  signer: signer(signatures),
  sender: sender({ address: signatures.address, proofs: [prover(signatures)] }, options),
});

/**
 * A local key, always a `Redacted`: it is never written anywhere. A value that is not a key
 * fails the layer with `Signer.Error` `"InvalidKey"`.
 */
export const privateKey = (
  key: Redacted.Redacted<string>,
  options?: Options,
): Layer.Layer<Signer | Sender, SignerError> =>
  both(Effect.map(ofKey(key), (signatures) => local(signatures, options)));

/** Anything that signs 32 bytes: a KMS, an HSM. */
export const fromSign = (
  signer: {
    readonly address: Address.Address;
    readonly sign: (digest: Hex.Hex) => Effect.Effect<Hex.Hex, SignerError>;
  },
  options?: Options,
): Layer.Layer<Signer | Sender> => both(Effect.succeed(local(ofSign(signer), options)));

/**
 * An account of any kind. It gives a `Sender` alone: how an account with code signs a message is
 * between it and its contract.
 */
export const make = (account: Account, options?: Options): Layer.Layer<Sender> =>
  Layer.succeed(Sender, sender(account, options));
