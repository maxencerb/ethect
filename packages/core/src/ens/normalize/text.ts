/*! Ported from @adraffy/ens-normalize, MIT License, Copyright (c) 2021 Andrew Raffensperger: the notice is in normalize.ts. */
/** Text as code points and back, and how a message prints what may not print. */
import { rules } from "./rules.ts";

/** The code points of a text. Half of a surrogate pair, alone, is one: no script has it. */
export const codePointsOf = (text: string): Array<number> => {
  const codePoints: Array<number> = [];
  for (let index = 0; index < text.length; index++) {
    const codePoint = text.codePointAt(index)!;
    codePoints.push(codePoint);
    // a pair is two code units
    if (codePoint > 0xffff) index++;
  }
  return codePoints;
};

// `String.fromCodePoint` takes its code points as arguments, and a call takes only so many.
const CHUNK = 4096;

/** The text of code points. */
export const textOf = (codePoints: ReadonlyArray<number>): string => {
  let text = "";
  for (let start = 0; start < codePoints.length; start += CHUNK) {
    text += String.fromCodePoint(...codePoints.slice(start, start + CHUNK));
  }
  return text;
};

/** A code point as a message writes it: `{200D}`. */
export const braced = (codePoint: number): string =>
  `{${codePoint.toString(16).toUpperCase().padStart(2, "0")}}`;

/**
 * A text between quotes. The mark after it reads left to right: it keeps the
 * rest of the message in its direction after a quote that reads the other way.
 */
export const quoted = (text: string): string => `"${text}"\u200E`;

/**
 * Text that is safe to print: an invisible character is written as its code
 * point, a leading combining mark gets a dotted circle to sit on, and what is
 * longer than `max` loses its middle.
 */
export const printable = (codePoints: ReadonlyArray<number>, max = Infinity): string => {
  const { combining, escaped } = rules();
  const half = max >> 1;
  const shown =
    codePoints.length > max
      ? [...codePoints.slice(0, half), 0x2026, ...codePoints.slice(-half)]
      : codePoints;
  return (
    (combining.has(codePoints[0]!) ? "◌" : "") +
    shown.map((cp) => (escaped.has(cp) ? braced(cp) : String.fromCodePoint(cp))).join("")
  );
};
