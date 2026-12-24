import { Data } from "effect";

/**
 * A phrase that is not one, or a key that cannot be derived. Exported as `Mnemonic.Error`.
 * `message` never holds a word: it says which one is wrong by its place.
 */
export class MnemonicError extends Data.TaggedError("MnemonicError")<{
  /**
   * - `WordCount`: not 12, 15, 18, 21 or 24 words
   * - `UnknownWord`: a word that is not in the list
   * - `Checksum`: every word is in the list, and they are not a phrase together
   * - `InvalidSeed`: not the 16 to 64 bytes BIP-32 derives from, or all of them zero
   * - `InvalidPath`: not a path of BIP-32, such as `m/44'/60'/0'/0/0`
   */
  readonly reason:
    | { readonly _tag: "WordCount" }
    | { readonly _tag: "UnknownWord" }
    | { readonly _tag: "Checksum" }
    | { readonly _tag: "InvalidSeed" }
    | { readonly _tag: "InvalidPath" };
  readonly message: string;
}> {}
