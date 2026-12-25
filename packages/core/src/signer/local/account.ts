import { Effect, type Layer } from "effect";
import { type Authorizer, both, type Sender, type Signer, three } from "../service.ts";
import type { Account, AuthorizingAccount } from "../Signer.ts";
import type { Account as Signs } from "../SignOnly.ts";
import { authorizing, local } from "./local.ts";
import type { LocalOptions } from "./nonces.ts";
import { type Authorizations, type Messages, recovered, type Signatures } from "./signs.ts";

// Declared in the file of their module, `Signer`.
export type { Account, AuthorizingAccount, Unsigned } from "../Signer.ts";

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

/** What signs authorizations among accounts: only some hardware and remote signers do. */
export type Authorizes = Pick<AuthorizingAccount, "address" | "signAuthorization">;

/** Whether an account signs authorizations. */
export const authorizes = <A extends object>(account: A): account is A & Authorizes =>
  "signAuthorization" in account;

/** The signatures of the authorizations of an account, each recovered as the others are. */
export const authorizations = (account: Authorizes): Authorizations => ({
  address: account.address,
  authorization: (authorization, digest) =>
    Effect.flatMap(account.signAuthorization(authorization), (signature) =>
      recovered(account.address, signature, digest),
    ),
});

/**
 * Layer: an account that signs transactions, messages and typed data itself. One that signs
 * authorizations too is an `Authorizer`: it can delegate to a contract (EIP-7702).
 */
export const make: {
  (account: AuthorizingAccount, options?: LocalOptions): Layer.Layer<Signer | Sender | Authorizer>;
  (account: Account, options?: LocalOptions): Layer.Layer<Signer | Sender>;
} = (account: Account, options?: LocalOptions): Layer.Layer<any> => {
  const signatures = asked(account);
  return authorizes(account)
    ? three(Effect.succeed(authorizing({ ...signatures, ...authorizations(account) }, options)))
    : both(Effect.succeed(local(signatures, options)));
};
