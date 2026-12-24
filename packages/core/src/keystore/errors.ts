import { Data } from "effect";

/**
 * A keystore that gives no key, or a key that cannot be put in one. Exported as
 * `Keystore.Error`. `message` quotes nothing of the password or the key, and of the file only how
 * much work it asks for.
 */
export class KeystoreError extends Data.TaggedError("KeystoreError")<{
  /**
   * - `InvalidFile`: not a keystore. `message` names the field that is missing or wrong
   * - `Unsupported`: a keystore of another version, or with a cipher or a key derivation that
   *   is not read here
   * - `TooCostly`: a file that asks for more work than a password is worth
   * - `WrongPassword`: not the password of this file, or the file was changed since
   * - `AddressMismatch`: the file names an address that is not the one of its key
   * - `InvalidKey`: what is encrypted, or to encrypt, is not a private key
   */
  readonly reason:
    | { readonly _tag: "InvalidFile" }
    | { readonly _tag: "Unsupported" }
    | { readonly _tag: "TooCostly" }
    | { readonly _tag: "WrongPassword" }
    | { readonly _tag: "AddressMismatch" }
    | { readonly _tag: "InvalidKey" };
  readonly message: string;
}> {}
