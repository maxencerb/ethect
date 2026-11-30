/**
 * Signers: what holds accounts and makes them sign. A local key, a wallet, or
 * the wallet an app is connected to, each a `Layer` providing {@link Signer}.
 */
import { Effect } from "effect";
import type * as Address from "../primitives/Address.ts";
import { SignerError } from "./errors.ts";
import { Signer } from "./service.ts";

export { connected } from "./connected.ts";
export { Rejected, SignerError as Error } from "./errors.ts";
export * as Estimate from "./Estimate.ts";
export { type Account, make, type Unsigned } from "./local/account.ts";
export { all } from "./local/all.ts";
export { capabilities } from "./local/capabilities.ts";
export { fromSign } from "./local/fromSign.ts";
export { type LocalOptions, Nonces } from "./local/nonces.ts";
export { privateKey } from "./local/privateKey.ts";
export { signMessage, signTransaction, signTypedData } from "./local/signing.ts";
export { type Capabilities, type Signed, Signer, type TypedData } from "./service.ts";
export { wallet } from "./wallet/wallet.ts";

/** The accounts the signer holds. */
export const accounts: Effect.Effect<
  ReadonlyArray<Address.Address>,
  SignerError,
  Signer
> = Signer.use((signer) => signer.accounts);

/** The first of them: the sender when no `from` is given. */
export const address: Effect.Effect<Address.Address, SignerError, Signer> = Effect.flatMap(
  accounts,
  ([first]) =>
    first === undefined
      ? Effect.fail(
          new SignerError({ reason: "Unauthorized", message: "The signer holds no account" }),
        )
      : Effect.succeed(first),
);
