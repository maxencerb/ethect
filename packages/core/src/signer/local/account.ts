import { Effect, type Layer } from "effect";
import { both, type Sender, type Signer } from "../service.ts";
import type { Account } from "../Signer.ts";
import type { Account as Signs } from "../Signing.ts";
import { local } from "./local.ts";
import type { LocalOptions } from "./nonces.ts";
import { type Messages, recovered, type Signatures } from "./signs.ts";

// Declared in the file of their module, `Signer`.
export type { Account, Unsigned } from "../Signer.ts";

/**
 * The signatures of messages and typed data of an account that is asked for each one. What it
 * gives is someone else's answer, a device's or a remote signer's: it has to recover the
 * account from the digest the service hashed.
 */
export const messages = (account: Signs): Messages => {
  const { address } = account;
  // called on the account, not taken from it: an account can be an object whose methods use `this`
  return {
    address,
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

/** The signatures of an account that signs transactions too, each recovered as the others are. */
const asked = (account: Account): Signatures => ({
  ...messages(account),
  transaction: (transaction, digest) =>
    Effect.flatMap(account.signTransaction(transaction), (signature) =>
      recovered(account.address, signature, digest),
    ),
});

/** Layer: an account that signs transactions, messages and typed data itself. */
export const make = (account: Account, options?: LocalOptions): Layer.Layer<Signer | Sender> =>
  both(Effect.succeed(local(asked(account), options)));
