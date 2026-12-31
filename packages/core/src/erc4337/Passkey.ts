/**
 * Passkeys: keys of the P-256 curve that a device or a password manager keeps, and that sign once
 * the person shows a finger, a face or a PIN. The key never reaches the page, and there is
 * nothing for the person to write down.
 *
 * A smart account can have one as its owner: `SmartAccount.coinbasePasskey`.
 */
import { Effect, Schema } from "effect";
import * as Hex from "../primitives/Hex.ts";
import type { SignerError, SignerRejected } from "../signer/errors.ts";
import type { PasskeyExists } from "./passkey/exists.ts";
import { Passkey } from "./passkey/service.ts";

export { browser } from "./passkey/browser.ts";
export { PasskeyExists as Exists } from "./passkey/exists.ts";
export { Passkey } from "./passkey/service.ts";

/**
 * What an app remembers of a passkey. Nothing in it is secret. The public key is given once, when
 * the passkey is made: without it the address of the account is lost to the app.
 */
// No interface: beside a value of its name, a linter takes one for a class, and each spread for a fault.
export type Credential = {
  /** What the browser calls it, in base64 for URLs. */
  readonly id: string;
  /** `x ‖ y`, 64 bytes. */
  readonly publicKey: Hex.Hex;
  /** The domain it was made for, when the page said one. */
  readonly rpId?: string;
};

/** Its Schema, to store one and to read it back. */
export const Credential: Schema.Codec<
  Credential,
  { readonly id: string; readonly publicKey: string; readonly rpId?: string }
> = Schema.Struct({
  id: Schema.String,
  publicKey: Hex.sized(64),
  rpId: Schema.optionalKey(Schema.String),
});

/** How a passkey is made. */
export interface CreateOptions {
  /** What the person sees when they pick one of their passkeys: an e-mail, a name. */
  readonly name: string;
  /** The app, as the dialog calls it. Default: the host of the page. */
  readonly app?: string;
  /**
   * The domain the passkey is for: the one of the page, which is the default, or one above it. A
   * passkey made for `example.com` signs on `app.example.com` too.
   */
  readonly rpId?: string;
  /**
   * The passkeys the person has for this account, or their ids. A device that has one of them makes
   * no other, and `create` fails with {@link Exists}. Give the owners as they are: an address among
   * them goes to the browser as the id of a passkey that no device has, and changes nothing. A
   * browser looks for passkeys of one domain, so give the `rpId` they were made with.
   */
  readonly exclude?: ReadonlyArray<string | Pick<Credential, "id" | "rpId">>;
}

/** Among which passkeys a person picks. */
export interface PickOptions {
  /** The domain they were made for: what `create` was given. Default: the domain of the page. */
  readonly rpId?: string;
}

/** What a passkey gives when it signs a challenge. */
export interface Assertion {
  /** What the authenticator says: a hash of the domain, and whether it saw the person. */
  readonly authenticatorData: Hex.Hex;
  /** The JSON the browser made, with the challenge and the origin of the page. */
  readonly clientDataJson: string;
  readonly r: bigint;
  /** Either of its two values: a contract is given the lower one. */
  readonly s: bigint;
}

/**
 * Makes a passkey. The browser shows its dialog, and a person who closes it is a
 * `Signer.Rejected`. Store what comes back.
 *
 * To add a second device to an account, give its passkeys as `exclude`:
 *
 * ```ts
 * Passkey.create({ name, exclude: owners });
 * ```
 *
 * On a device that has one of them this is a {@link Exists}, and nothing is made: two passkeys of
 * one device are lost together.
 *
 * ```text
 * service   Passkey
 * RPC       none
 * ```
 */
export const create = (
  options: CreateOptions,
): Effect.Effect<Credential, PasskeyExists | SignerRejected | SignerError, Passkey> =>
  Effect.flatMap(Passkey, ({ create }) => create(options));

/**
 * Has a person who comes back pick one of the passkeys they made for this domain. The browser says
 * which one, by its `id`, and not its public key: find that where the app stored the credential.
 *
 * The person has shown a finger, a face or a PIN, and nobody has checked it: this signs nobody in.
 *
 * ```text
 * service   Passkey
 * RPC       none
 * ```
 */
export const pick = (
  options: PickOptions = {},
): Effect.Effect<Pick<Credential, "id" | "rpId">, SignerRejected | SignerError, Passkey> =>
  Effect.flatMap(Passkey, ({ pick }) => pick(options));
