/**
 * What each character is worth as a hex digit, 16 for what is none. A node's answers are mostly
 * hex, and reading it from a table costs less than a pattern and a parse of each value. Built by a
 * call, which the build marks pure: a program that reads no hex drops it.
 */
const DIGITS = (() => {
  const digits = new Uint8Array(128).fill(16);
  for (let digit = 0; digit < 16; digit++) {
    digits["0123456789abcdef".charCodeAt(digit)] = digit;
    digits["0123456789ABCDEF".charCodeAt(digit)] = digit;
  }
  return digits;
})();

/** What the character at `index` is worth as a hex digit: 16 for one that is none. */
export const digitAt = (text: string, index: number): number =>
  DIGITS[text.charCodeAt(index)] ?? 16;
