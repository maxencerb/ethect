/** What the tests of the phrases share. */
import { Cause, Effect, Exit, Redacted } from "effect";
import { Hex } from "../../src/index.ts";
import { Mnemonic } from "../../src/mnemonic.ts";
import { ok } from "../crypto/keys.ts";

/** The bytes of hex. */
export const bytesOf = (hex: Hex.Hex) => ok(Hex.toBytesResult(hex));

/** A phrase someone gives, checked. */
export const given = (phrase: string, wordlist: Mnemonic.Wordlist) =>
  Mnemonic.make(Redacted.make(phrase), wordlist);

/** The message of the defect an effect ends with: it did not succeed, and it did not fail. */
export const defectOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), (exit) => {
    if (Exit.isSuccess(exit) || !Cause.hasDies(exit.cause)) throw new Error("There is no defect");
    return String(Cause.squash(exit.cause));
  });

/** How many words the phrase of so many random bytes has. */
export const wordsOf = (entropy: Uint8Array) =>
  ((entropy.length / 4) * 3) as 12 | 15 | 18 | 21 | 24;
