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
  index < WORDS.length ? `the ${WORDS[index]}` : `number ${index + 1}`;
