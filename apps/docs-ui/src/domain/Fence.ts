/**
 * A code fence's info string, after its language:
 *
 *     ```ts title="main.ts" {3,7-9} collapse={1-4}
 *
 * - `title`: the file name, shown above the code and used as its tab in `:::Files`.
 * - `{3,7-9}`: lines to mark, numbered from 1.
 * - `collapse={1-4}`: lines folded behind a "4 collapsed lines" toggle (imports, setup).
 */
export interface Fence {
  readonly title: string | undefined;
  readonly marked: ReadonlySet<number>;
  readonly collapsed: Range | undefined;
}

/** Lines `from` to `to`, both included, numbered from 1. */
export interface Range {
  readonly from: number;
  readonly to: number;
}

export const parseFence = (meta: string): Fence => {
  const title = /title="([^"]*)"/.exec(meta)?.[1];
  const collapse = /collapse=\{(\d+)-(\d+)\}/.exec(meta);
  const marks = /(?:^|\s)\{([\d,\s-]+)\}/.exec(meta)?.[1] ?? "";
  return {
    title,
    marked: new Set(ranges(marks).flatMap(({ from, to }) => lines(from, to))),
    collapsed:
      collapse === null ? undefined : { from: Number(collapse[1]), to: Number(collapse[2]) },
  };
};

const ranges = (list: string): ReadonlyArray<Range> =>
  list
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => {
      const [from = "", to = from] = part.split("-");
      return { from: Number(from), to: Number(to) };
    });

const lines = (from: number, to: number): ReadonlyArray<number> =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

/** A token of highlighted code: its text alone when it has no colour, or its text and its kind. */
export type Token = string | readonly [text: string, kind: string];

/** A highlighted fence, as `build/highlight.ts` writes it: its lines, each a list of tokens. */
export type Lines = ReadonlyArray<ReadonlyArray<Token>>;
