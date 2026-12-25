import { Result } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import { quoted } from "../../internal/quoted.ts";
import * as Hex from "../../primitives/Hex.ts";

/** The bytes ABI data is, when its hex is whole bytes. */
export const bytesOf = (data: Hex.Hex): Result.Result<Uint8Array, AbiError> =>
  typeof data === "string" && data.length % 2 !== 0
    ? Result.fail(new AbiError({ message: `Expected whole bytes of hex, got ${quoted(data)}` }))
    : Result.mapError(Hex.toBytesResult(data), ({ message }) => new AbiError({ message }));

/** What a hex digit is worth, by its character code: 16 or more for what is none. */
const DIGITS = (() => {
  const digits = new Uint8Array(128).fill(255);
  for (let digit = 0; digit < 10; digit++) digits[48 + digit] = digit;
  for (let letter = 0; letter < 6; letter++)
    digits[65 + letter] = digits[97 + letter] = 10 + letter;
  return digits;
})();

/**
 * The words of the topics from `from` on, one after the other, read into one
 * buffer: the indexed fields of an event, as ABI data. None when one of them
 * is not a word, 32 bytes of hex.
 */
export const wordsOf = (topics: ReadonlyArray<string>, from: number): Uint8Array | undefined => {
  const words = new Uint8Array(Math.max(0, topics.length - from) * 32);
  for (let topic = from; topic < topics.length; topic++) {
    const hex = topics[topic]!;
    if (hex.length !== 66 || hex.charCodeAt(0) !== 48 || hex.charCodeAt(1) !== 120) {
      return undefined;
    }
    const at = (topic - from) * 32;
    for (let index = 0; index < 32; index++) {
      // past the table, a character is no digit either
      const high = DIGITS[hex.charCodeAt(2 + index * 2)] ?? 255;
      const low = DIGITS[hex.charCodeAt(3 + index * 2)] ?? 255;
      if ((high | low) > 15) return undefined;
      words[at + index] = (high << 4) | low;
    }
  }
  return words;
};
