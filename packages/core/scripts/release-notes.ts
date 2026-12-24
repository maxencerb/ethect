/**
 * The entry of a version in a `CHANGELOG.md`, cut to what a GitHub release takes.
 *
 * changesets/action creates the release of a tag with the entry of its version as the text, and
 * GitHub refuses a text that is too long: npm would have the package, and its release would be
 * missing. A cut entry ends with a link to the whole file.
 */

/** The most characters GitHub takes as the text of a release. */
export const RELEASE_LIMIT = 125_000;

/** A line of the changelog, with where it starts and ends, its newline left out. */
interface Line {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

const linesOf = (text: string): ReadonlyArray<Line> => {
  let start = 0;
  return text.split("\n").map((line) => {
    const at = { text: line, start, end: start + line.length };
    start = at.end + 1;
    return at;
  });
};

/** What closes the block of code that is open at the end of these lines, or nothing. */
const closing = (lines: ReadonlyArray<Line>): string => {
  let open: string | undefined;
  for (const { text } of lines) {
    const fence = /^\s*`{3,}/.exec(text)?.[0];
    if (fence === undefined) continue;
    if (open === undefined) open = fence;
    else if (text.trim() === open.trim()) open = undefined;
  }
  return open === undefined ? "" : `\n${open}`;
};

/**
 * The changelog, with the entry of `version` no longer than `limit`. The entry ends after the
 * last change that fits whole, and the link follows. When the first change alone is too long, it
 * ends after the last line that fits. An entry that fits is left as it is, and so is every other
 * version.
 */
export const cutEntry = (
  changelog: string,
  options: { readonly version: string; readonly link: string; readonly limit?: number },
): string => {
  const { limit = RELEASE_LIMIT, link, version } = options;
  const lines = linesOf(changelog);
  // the text of a change is indented by two spaces: what starts a line is of the changelog itself
  const heading = lines.findIndex(({ text }) => text.trimEnd() === `## ${version}`);
  if (heading === -1) return changelog;
  const next = lines.findIndex(({ text }, index) => index > heading && text.startsWith("## "));
  const entry = lines.slice(heading + 1, next === -1 ? undefined : next);
  const [first] = entry;
  const last = entry.at(-1);
  if (first === undefined || last === undefined || last.end - first.start <= limit) {
    return changelog;
  }

  const notice = `\n\n**The list goes on:** [the whole changelog of ${version}](${link}).\n`;
  const fits = (kept: ReadonlyArray<Line>): boolean =>
    (kept.at(-1)?.end ?? first.start) - first.start + closing(kept).length + notice.length <= limit;

  // the lines before each change, without the blank ones and the heading right before it
  const before = (index: number): ReadonlyArray<Line> => {
    let end = index;
    while (end > 0 && /^(#|\s*$)/.test(entry[end - 1]!.text)) end--;
    return entry.slice(0, end);
  };
  const whole = entry
    .flatMap(({ text }, index) => (text.startsWith("- ") ? [before(index)] : []))
    .findLast((kept) => kept.length > 0 && fits(kept));
  const kept =
    whole ??
    entry.slice(
      0,
      entry.findLastIndex((_, index) => fits(entry.slice(0, index))),
    );

  const cut = kept.at(-1)?.end ?? first.start;
  const rest = next === -1 ? "" : `\n${changelog.slice(lines[next]!.start)}`;
  return `${changelog.slice(0, cut)}${closing(kept)}${notice}${rest}`;
};
