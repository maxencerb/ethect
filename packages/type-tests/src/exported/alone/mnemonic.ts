/**
 * A program of seed phrases alone: it imports `@ethect/core/mnemonic`, and never `@ethect/core`.
 */
import { Mnemonic } from "@ethect/core/mnemonic";
import { english } from "@ethect/core/mnemonic/english";

export const wordlist = english;
export const fresh = Mnemonic.generate(english);
export const phraseOf = (typed: Parameters<typeof Mnemonic.make>[0]) =>
  Mnemonic.make(typed, english);
export const seedOf = (phrase: Mnemonic.Mnemonic) => Mnemonic.toSeed(phrase);
export const keyOf = (seed: Parameters<typeof Mnemonic.privateKey>[0]) =>
  Mnemonic.privateKey(seed, Mnemonic.path(0));
export const signerOf = (phrase: Mnemonic.Mnemonic) => Mnemonic.signer(phrase);
/** Names no type of the library: what each function takes and gives is found through its path. */
export const wrapped = <Phrase extends Mnemonic.Mnemonic>(phrase: Phrase) => ({
  phrase,
  signer: Mnemonic.signer(phrase),
  signerOf: Mnemonic.signer,
});
