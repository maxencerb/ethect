/**
 * A signature being read, one word at a time. Spaces between words are
 * skipped. The first thing found wrong is kept, and nothing is read after it.
 */

export interface Reader {
  readonly text: string;
  /** Where what is read next starts. */
  position: number;
  /** Why the text is no signature, and where it stops being one. */
  failure: { readonly reason: string; readonly position: number } | undefined;
}

export const readerOf = (text: string): Reader => ({ text, position: 0, failure: undefined });

const SPACES = /\s*/y;
const WORD = /[A-Za-z_$][A-Za-z0-9_$]*/y;
const DIGITS = /\d+/y;

/** Refuses the text, at `position`. What is already refused stays refused for its first reason. */
export const refuse = (reader: Reader, reason: string, position = reader.position): void => {
  reader.failure ??= { reason, position };
};

/** Moves past the spaces at the position, and gives where that is. */
export const skip = (reader: Reader): number => {
  SPACES.lastIndex = reader.position;
  SPACES.test(reader.text);
  reader.position = SPACES.lastIndex;
  return reader.position;
};

/** What a pattern finds at the position: it is then read. Nothing once the text is refused. */
const found = (reader: Reader, pattern: RegExp): string | undefined => {
  if (reader.failure !== undefined) return undefined;
  pattern.lastIndex = skip(reader);
  const match = pattern.exec(reader.text)?.[0];
  if (match !== undefined) reader.position = pattern.lastIndex;
  return match;
};

/** The word at the position: a name, a type or a keyword. */
export const word = (reader: Reader): string | undefined => found(reader, WORD);

/** The digits at the position. */
export const digits = (reader: Reader): string | undefined => found(reader, DIGITS);

/** The word at the position when it is one of `words`. Any other word is left to be read. */
export const keyword = <Word extends string>(
  reader: Reader,
  words: ReadonlyArray<Word>,
): Word | undefined => {
  const start = reader.position;
  const read = word(reader);
  if (read !== undefined && words.includes(read as Word)) return read as Word;
  reader.position = start;
  return undefined;
};

/** Whether `symbol` is at the position: it is then read. */
export const symbol = (reader: Reader, symbol: string): boolean => {
  if (reader.failure !== undefined || !reader.text.startsWith(symbol, skip(reader))) return false;
  reader.position += symbol.length;
  return true;
};

/** Reads `symbol`, or refuses the text for what is there in its place. */
export const expect = (reader: Reader, symbol_: string, what: string): void => {
  if (!symbol(reader, symbol_)) refuse(reader, `${what} is expected`);
};

/** Refuses a text that goes on where it should end, for `reason`. */
export const end = (reader: Reader, reason: string): void => {
  if (skip(reader) < reader.text.length) refuse(reader, reason);
};

/** How much of a text a message repeats: a signature may be megabytes long. */
const MOST_QUOTED = 1000;

const quoted = (text: string): string =>
  JSON.stringify(text.length > MOST_QUOTED ? `${text.slice(0, MOST_QUOTED)}…` : text);

/**
 * Why a text is no signature: the text, the reason, and where it stopped.
 *
 * ```text
 * Cannot parse "function f(uint7 x)": uint7 is not a type, at character 11: "uint7 x)"
 * ```
 */
export const failureOf = ({ text, failure }: Reader): string | undefined => {
  if (failure === undefined) return undefined;
  const where =
    failure.position >= text.length
      ? "at its end"
      : failure.position === 0
        ? "at its start"
        : `at character ${failure.position}: ${quoted(text.slice(failure.position))}`;
  return `Cannot parse ${quoted(text)}: ${failure.reason}, ${where}`;
};
