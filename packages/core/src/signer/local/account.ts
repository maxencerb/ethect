import { Effect, Layer } from "effect";
import { Signer } from "../service.ts";
import type { Account } from "../Signer.ts";
import { recovered, type Signatures, service } from "./local.ts";
import type { LocalOptions } from "./nonces.ts";

// Declared in the file of their module, `Signer`.
export type { Account, Unsigned } from "../Signer.ts";

/**
 * The signatures of an account that is asked for each one. What it gives is
 * someone else's answer, a device's or a remote signer's: it has to recover
 * the account from the digest the service hashed.
 */
const asked = (account: Account): Signatures => {
  const { address } = account;
  // called on the account, not taken from it: an account can be an object whose methods use `this`
  return {
    address,
    transaction: (transaction, digest) =>
      Effect.flatMap(account.signTransaction(transaction), (signature) =>
        recovered(address, signature, digest),
      ),
    message: (message, digest) =>
      Effect.flatMap(account.signMessage(message), (signature) =>
        recovered(address, signature, digest),
      ),
    typedData: (data, digest) =>
      Effect.flatMap(account.signTypedData(data), (signature) =>
        recovered(address, signature, digest),
      ),
  };
};

/** An account that signs transactions, messages and typed data itself. */
export const make = (account: Account, options?: LocalOptions): Layer.Layer<Signer> =>
  Layer.succeed(Signer)(service(asked(account), options));
