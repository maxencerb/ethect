import { Result } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import { abiError, failed } from "../../internal/abiError.ts";
import { digitAt } from "../../internal/digits.ts";
import { quoted } from "../../internal/quoted.ts";
import * as Hex from "../../primitives/Hex.ts";

/** The bytes ABI data is, when its hex is whole bytes. */
export const bytesOf = (data: Hex.Hex): Result.Result<Uint8Array, AbiError> =>
  typeof data === "string" && data.length % 2 !== 0
    ? failed("InvalidData", `Expected whole bytes of hex, got ${quoted(data)}`)
    : Result.mapError(Hex.toBytesResult(data), ({ message }) => abiError("InvalidData", message));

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
      const high = digitAt(hex, 2 + index * 2);
      const low = digitAt(hex, 3 + index * 2);
      if ((high | low) > 15) return undefined;
      words[at + index] = (high << 4) | low;
    }
  }
  return words;
};
