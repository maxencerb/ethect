/** What does not show in a text: a control, a space of no width, half a character. */
const HIDDEN = /\p{C}/gu;

/** What a terminal obeys, or turns a text around: not what ends a line, and not a tab. */
const OBEYED = /[^\P{Cc}\n\t]|[\p{Zl}\p{Zp}\p{Bidi_Control}]/gu;

/** A character by its number, as Unicode writes it: `U+00A0`. */
export const numberOf = (character: string): string =>
  `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

/** A character that does not show, written as its code: `<U+202E>`. */
export const coded = (hidden: string): string => `<${numberOf(hidden)}>`;

/** A value as text: one that cannot be, such as an object with no prototype, by its type. */
export const textOf = (given: unknown): string => {
  try {
    return String(given);
  } catch {
    return `a value of type ${typeof given}`;
  }
};

/**
 * What a message shows of a value it was given: its first characters, a hundred of them unless
 * `most` says otherwise. A message is read by a person and kept in logs, and the value may be
 * megabytes of calldata. What does not show is written as its code: it may be why the value was
 * refused, and it could end the line of a log or turn its text around.
 */
export const quoted = (given: unknown, most = 100): string => {
  const text = textOf(given);
  return (text.length > most ? `${text.slice(0, most)}…` : text).replace(HIDDEN, coded);
};

/**
 * The id that a wallet gave to what it took, or the hash that a node says, as a message names it. An
 * id is any text, of 4,096 bytes at most by EIP-5792, and most are of two hashes or fewer. A hash that
 * was read has the length of one, and any character.
 */
export const idIn = (id: string | undefined): string => quoted(id, 200);

/**
 * The words of a node or of a wallet, whole and on their lines, as a message repeats them. A
 * contract writes some of them: what a terminal would obey, or what turns a text around, is
 * written as its code.
 */
export const plainly = (said: string): string => said.replace(OBEYED, coded);

/**
 * The words of a failure, to go on after them: without the periods and the spaces that end them. It
 * is read from its end. A pattern would try each period of a text that a contract may have written.
 */
export const unended = (said: string): string => {
  let end = said.length;
  while (end > 0 && /[.\s]/.test(said[end - 1]!)) end--;
  return said.slice(0, end);
};

/**
 * The characters of an address. A private key has 64 digits, and the shortest seed phrase 47
 * characters.
 */
export const LONGEST = 42;

/**
 * What a message shows of a text a person gave. One that is longer than `most` can be a secret in
 * the wrong field: none of it is quoted, and its length is said. `most` stays below the 64 digits
 * of a private key. `the` is the word before "text". What is no text, such as a number out of a
 * JSON body, is named by its type. What a node answered is {@link quoted}.
 */
export const typed = (given: unknown, most = LONGEST, the = "a"): string => {
  if (typeof given !== "string") return `a value of type ${typeof given}`;
  return given.length > most ? `${the} text of ${given.length} characters` : quoted(given);
};
