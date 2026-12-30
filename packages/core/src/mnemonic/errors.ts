import { Data } from "effect";

/**
 * A phrase or an extended key that is not one, or a key that cannot be derived. Exported as `Mnemonic.Error`.
 * `message` never holds a word, nor an extended key: it says which word is wrong by its place.
 */
export class MnemonicError extends Data.TaggedError("MnemonicError")<{
  /**
   * - `WordCount`: not 12, 15, 18, 21 or 24 words
   * - `UnknownWord`: a word that is not in the list
   * - `Checksum`: every word is in the list, and they are not a phrase together
   * - `InvalidSeed`: not the 16 to 64 bytes BIP-32 derives from, or all of them zero
   * - `InvalidPath`: not a path of BIP-32, such as `m/44'/60'/0'/0/0`, or no index of an address
   * - `InvalidExtendedKey`: not an extended key of the kind that is asked for, `xpub…` or `xprv…`
   * - `Hardened`: a hardened index, such as `44'`, under a public key: only a private key has it
   */
  readonly reason:
    | { readonly _tag: "WordCount" }
    | { readonly _tag: "UnknownWord" }
    | { readonly _tag: "Checksum" }
    | { readonly _tag: "InvalidSeed" }
    | { readonly _tag: "InvalidPath" }
    | { readonly _tag: "InvalidExtendedKey" }
    | { readonly _tag: "Hardened" };
  readonly message: string;
}> {}
