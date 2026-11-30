import type { Hex } from "../../src/index.ts";

/**
 * ABI data from its 32-byte words, as the specification writes them: a short
 * word is a number and is padded on the left, a word written in full is kept.
 */
export const words = (...digits: ReadonlyArray<string>): Hex.Hex =>
  `0x${digits.map((word) => word.padStart(64, "0")).join("")}`;

/** A word whose bytes start on the left, as those of `bytesN` and of a text do. */
export const left = (digits: string) => digits.padEnd(64, "0");
