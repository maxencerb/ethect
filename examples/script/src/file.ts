import { Data } from "effect";

/** A line of the file, as it was written. */
export interface Row {
  /** Its number in the file, from 1, as an editor counts. */
  readonly line: number;
  readonly to: string;
  readonly amount: string;
  readonly token: string;
}

/** All that is wrong, a sentence each: a person fixes them together. */
export class Wrong extends Data.TaggedError("Wrong")<{ readonly problems: ReadonlyArray<string> }> {
  override readonly message = this.problems.join("\n");
}

const HEADER = "to,amount,token";

/** Reads `to,amount,token`, a line per payment. Empty lines, and those that start with #, are left out. */
export const parse = (text: string) => {
  const lines = text
    .replace(/^\uFEFF/, "") // Excel starts a file with it
    .split(/\r?\n/)
    .map((content, index) => ({ line: index + 1, content: content.trim() }))
    .filter(({ content }) => content !== "" && !content.startsWith("#"));
  const [header, ...rest] = lines;
  const rows: Array<Row> = [];
  const problems: Array<string> = [];

  if (header?.content.toLowerCase().replaceAll(" ", "") !== HEADER) {
    problems.push(`line ${header?.line ?? 1}: expected the header "${HEADER}"`);
  }
  for (const { line, content } of rest) {
    // What is wrong is shown as it was written, and a terminal obeys these characters.
    if (/[^\P{Cc}\t]/u.test(content)) {
      problems.push(`line ${line}: it holds a character that is no text`);
      continue;
    }
    const [to, amount, token, ...more] = content.split(",").map((cell) => cell.trim());
    if (to && amount && token && more.length === 0) rows.push({ line, to, amount, token });
    else problems.push(`line ${line}: expected a name or an address, an amount and a token`);
  }
  if (rows.length === 0 && problems.length === 0) problems.push("the file has no payment");
  return { rows, problems };
};
