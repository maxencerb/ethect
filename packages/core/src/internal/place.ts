const WORDS = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
];

/** Where a value is in a list, as a message says it: `the second` for 1, `number 11` for 10. */
export const placeOf = (index: number): string =>
  WORDS[index] === undefined ? `number ${index + 1}` : `the ${WORDS[index]}`;

/** Which call of a list, to open a sentence: `The second call` for 1, `Call number 11` for 10. */
export const callAt = (index: number): string =>
  WORDS[index] === undefined ? `Call number ${index + 1}` : `The ${WORDS[index]} call`;
