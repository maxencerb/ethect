/** Seed phrases. The services of a signer are of a module this file does not import. */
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
