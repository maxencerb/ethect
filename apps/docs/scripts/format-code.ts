/**
 * Formats the code of the pages at 80 characters, the width of the box that shows it. A longer
 * line is cut at the right, and the reader has to scroll.
 *
 * `vp check` leaves the pages alone: the formatter would also write their tables and their prose
 * its own way, and it does not know the lines a fence marks. So this script gives it each ts and
 * tsx fence of src/content/docs, and of the `AGENTS.md` of each published package, and does the rest
 * itself:
 *
 * - a comment that is too long is broken over lines, at the end of a sentence or of a clause when
 *   there is one near. The words stay the same;
 * - a comment at the end of a line that is too long moves: above the line, or below it when it is
 *   the value of the line (`// "0x…"`);
 * - the lines a fence names in its meta (`{3-5,9}`, `collapse={1-8}`) follow their code.
 *
 * A string, a type or a link that is longer than the box stays: there is nowhere to break it.
 *
 * Each fence is read again once written: the script stops if anything but white space, commas,
 * parentheses and the kind of quotes has changed.
 *
 *   bun run format:code                      # writes the pages
 *   bun run format:code guides/errors        # only the pages whose path contains a filter
 *   bun run check:format                     # writes nothing, and fails if a page would change
 *
 * It needs no build of the packages.
 */

import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { ScriptKind, SyntaxKind, type Node } from "typescript/ast";
import { API } from "typescript/sync";
import { format } from "vite-plus/fmt";

const WIDTH = 80;

const contentDir = fileURLToPath(new URL("../src/content/docs", import.meta.url));
/** What an agent reads in each published package. `check:packages` says when its copy is behind. */
const AGENTS = ["core", "ui", "walletconnect"].map((name) =>
  join("../../../../../packages", name, "AGENTS.md"),
);
const args = process.argv.slice(2);
const check = args.includes("--check");
const filters = args.filter((arg) => !arg.startsWith("--"));

// ── reading a fence ──────────────────────────────────────────────────────────

interface Piece {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

using compiler = new API();

/** The tokens and the comments of a module. What is between two tokens is white space and comments. */
function read(code: string, tsx: boolean): { tokens: Piece[]; comments: Piece[] } {
  using parsed = compiler.createSourceFile(tsx ? "fence.tsx" : "fence.ts", code, {
    scriptKind: tsx ? ScriptKind.TSX : ScriptKind.TS,
  });
  const file = parsed.sourceFile;
  const tokens: Piece[] = [];
  const comments: Piece[] = [];
  let last = 0;
  const visit = (node: Node): void => {
    if (node.kind >= SyntaxKind.FirstJSDocNode && node.kind <= SyntaxKind.LastJSDocNode) return;
    const children = node.getChildren(file);
    if (children.length > 0) return children.forEach(visit);
    if (node.kind >= SyntaxKind.FirstNode && node.kind !== SyntaxKind.EndOfFile) return;
    const start = node.kind === SyntaxKind.JsxText ? node.pos : node.getStart(file);
    for (const comment of code.slice(last, start).matchAll(/\/\/.*|\/\*[^]*?\*\//g)) {
      const at = last + comment.index;
      comments.push({ text: comment[0], start: at, end: at + comment[0].length });
    }
    last = node.end;
    if (node.kind === SyntaxKind.JsxText) {
      // the formatter moves the words of a text from line to line
      for (const word of code.slice(start, node.end).matchAll(/\S+/g)) {
        const at = start + word.index;
        tokens.push({ text: word[0], start: at, end: at + word[0].length });
      }
    } else if (node.end > start) {
      tokens.push({ text: code.slice(start, node.end), start, end: node.end });
    }
  };
  visit(file);
  return { tokens, comments };
}

/** What has to be the same before and after: the code, then the words of the comments. */
function substance(code: string, tsx: boolean): string {
  const { tokens, comments } = read(code, tsx);
  const program = tokens.map(({ text }) => text).join("");
  const words = comments.map(({ text }) =>
    text.replace(/^\/\*\*?|\*\/$|^\s*\*(?= |$)|^\/\//gm, ""),
  );
  return [
    program.replaceAll('{" "}', "").replace(/[\s,;()'"|]/g, ""),
    words.join("").replace(/\s/g, ""),
  ].join("\n");
}

// ── comments ─────────────────────────────────────────────────────────────────

/** Breaks a text into as few lines as it takes, of about one length, where it reads best. */
function wrap(text: string, width: number): string[] {
  const words = text.split(/ +/);
  // what a break after each word costs: little after a clause, much inside quotes or brackets
  const costs: number[] = [];
  let depth = 0;
  let quoted = "";
  for (const word of words) {
    for (const char of word) {
      if (quoted !== "") quoted = char === quoted ? "" : quoted;
      else if (char === '"' || char === "`") quoted = char;
      else if ("([{".includes(char)) depth += 1;
      else if (")]}".includes(char)) depth -= 1;
    }
    const inside = quoted !== "" ? 2000 : Math.max(depth, 0) * 150;
    costs.push(inside + (/[.!?]$/.test(word) ? -300 : /[,:;]$/.test(word) ? -150 : 0));
  }
  const best: Array<{ cost: number; next: number }> = [];
  best[words.length] = { cost: 0, next: words.length };
  for (let from = words.length - 1; from >= 0; from -= 1) {
    let length = -1;
    for (let to = from; to < words.length; to += 1) {
      length += 1 + (words[to] ?? "").length;
      if (length > width && to > from) break;
      const rest = best[to + 1]?.cost ?? 0;
      const slack = Math.max(width - length, 0) ** 2;
      const cost = 100_000 + slack + rest + (to + 1 < words.length ? (costs[to] ?? 0) : 0);
      if (best[from] === undefined || cost < best[from].cost) best[from] = { cost, next: to + 1 };
    }
  }
  const lines: string[] = [];
  for (let at = 0; at < words.length; at = best[at]?.next ?? words.length) {
    lines.push(words.slice(at, best[at]?.next).join(" "));
  }
  return lines;
}

/** A comment that shows a value or a type, and not a sentence. */
const isValue = (text: string): boolean =>
  /^(["'`[{<→]|0x|-?[\d_.]+n?([,;:)]|$)|(true|false|undefined|null|never)\b|[A-Z][\w.]*[<(])/.test(
    text,
  );

/** Wraps the lines that are too long. What was already broken goes on in the lines after it. */
function reflow(lines: ReadonlyArray<string>, width: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    let text = lines[i] ?? "";
    if (text.length <= width) {
      out.push(text);
      continue;
    }
    const pad = /^ */.exec(text)?.[0] ?? "";
    while (!/[.:!?]$/.test(text) && !isValue(text.trim())) {
      const next = lines[i + 1];
      if (next === undefined || !/^[a-z`("]/.test(next)) break;
      text = `${text} ${next}`;
      i += 1;
    }
    // the rest of an object, or of a type, is inside it
    const hang = /^([{[]|[A-Z][\w.]*<)/.test(text.trim()) ? `${pad}  ` : pad;
    const [first = "", ...rest] = wrap(text.trim(), width - hang.length);
    out.push(pad + first, ...rest.map((line) => hang + line));
  }
  return out;
}

/** The code with one round of its comments broken or moved. */
function fitComments(code: string, tsx: boolean): string {
  const { tokens, comments } = read(code, tsx);
  const lineStart = (at: number): number => code.lastIndexOf("\n", at - 1) + 1;
  const lineEnd = (at: number): number => {
    const end = code.indexOf("\n", at);
    return end === -1 ? code.length : end;
  };
  const isLong = (from: number, to: number): boolean =>
    code
      .slice(from, to)
      .split("\n")
      .some((line) => line.length > WIDTH);
  const edits: Array<{ from: number; to: number; text: string }> = [];

  for (let i = 0; i < comments.length; i += 1) {
    const comment = comments[i];
    if (comment === undefined) continue;
    const from = lineStart(comment.start);
    const before = code.slice(from, comment.start);
    const alone = before.trim() === "";

    if (comment.text.startsWith("/*")) {
      const to = lineEnd(comment.end);
      if (!alone || to !== comment.end || !comment.text.startsWith("/**") || !isLong(from, to))
        continue;
      const text = comment.text.slice(3, -2).split("\n");
      const inner = text.map((line, n) => line.replace(n === 0 ? /^ / : /^\s*\* ?/, "").trimEnd());
      if (inner[0] === "") inner.shift();
      if (inner.at(-1) === "") inner.pop();
      const wrapped = reflow(inner, WIDTH - before.length - 3);
      const body = wrapped.map((line) => `${before} * ${line}`.trimEnd());
      edits.push({ from, to, text: [`${before}/**`, ...body, `${before} */`].join("\n") });
      continue;
    }

    if (alone) {
      // the comments right under it, at the same column, are its next lines
      const group = [comment];
      for (let next = comments[i + 1]; next !== undefined; next = comments[i + 1]) {
        const previous = group.at(-1) ?? comment;
        if (code.slice(previous.end, next.start) !== `\n${before}` || !next.text.startsWith("//"))
          break;
        group.push(next);
        i += 1;
      }
      const to = group.at(-1)?.end ?? comment.end;
      if (!isLong(from, to)) continue;
      const texts = group.map(({ text }) => text.replace(/^\/\/ ?/, "").trimEnd());
      const wrapped = reflow(texts, WIDTH - before.length - 3);
      edits.push({
        from,
        to,
        text: wrapped.map((line) => `${before}// ${line}`.trimEnd()).join("\n"),
      });
      continue;
    }

    if (comment.end - from <= WIDTH) continue;
    // a line that starts inside a string or a text of JSX has no room for a comment above it
    if (tokens.some((token) => token.start < from && token.end > from)) continue;
    const indent = /^\s*/.exec(before)?.[0] ?? "";
    const line = before.trimEnd();
    const to = lineEnd(comment.end);
    const text = `${indent}${comment.text}`;
    if (isValue(comment.text.slice(2).trim()) && /[;,]$/.test(line)) {
      // a blank line after it, or it would read as the comment of the next statement
      const next = code.slice(to + 1, lineEnd(to + 1)).trim();
      const apart = next.startsWith("//") || (line.endsWith(";") && !/^([)\]}]|$)/.test(next));
      edits.push({ from, to, text: `${line}\n${text}${apart ? "\n" : ""}` });
    } else {
      edits.push({ from, to, text: `${text}\n${line}` });
    }
  }

  return edits.reduceRight(
    (out, { from, to, text }) => out.slice(0, from) + text + out.slice(to),
    code,
  );
}

// ── the lines a fence names ──────────────────────────────────────────────────

/** For each line of `before`, the lines of `after` that have its code, or its words if it is a comment. */
function follow(before: string, after: string, tsx: boolean): Map<number, number[]> {
  const old = read(before, tsx);
  const now = read(after, tsx);
  const at = (code: string) => {
    const starts = [0, ...[...code.matchAll(/\n/g)].map(({ index }) => index + 1)];
    return (offset: number): number => starts.findLastIndex((start) => start <= offset) + 1;
  };
  const oldLine = at(before);
  const newLine = at(after);
  const lines = new Map<number, number[]>();

  const pair = (
    a: ReadonlyArray<Piece>,
    b: ReadonlyArray<Piece>,
    only: (line: number) => boolean,
  ) => {
    // the longest common sequence: the formatter adds and takes away commas and parentheses
    const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    const same = (i: number, j: number) => a[i]?.text === b[j]?.text;
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        table[i]![j] = same(i, j)
          ? table[i + 1]![j + 1]! + 1
          : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
      }
    }
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
      if (same(i, j)) {
        const from = oldLine(a[i]!.start);
        const to = oldLine(a[i]!.end - 1);
        const first = newLine(b[j]!.start);
        for (let line = from; line <= to; line += 1) {
          if (only(line)) lines.set(line, [...(lines.get(line) ?? []), first + line - from]);
        }
        i += 1;
        j += 1;
      } else if (table[i + 1]![j]! >= table[i]![j + 1]!) i += 1;
      else j += 1;
    }
  };

  const code = (pieces: ReadonlyArray<Piece>) =>
    pieces
      .filter(({ text }) => text !== ",")
      .map((piece) => ({ ...piece, text: piece.text.replace(/^'(.*)'$/, '"$1"') }));
  pair(code(old.tokens), code(now.tokens), () => true);

  const withCode = new Set(lines.keys());
  const words = (comments: ReadonlyArray<Piece>): Piece[] =>
    comments.flatMap(({ text, start }) =>
      [...text.matchAll(/[^\s*/]\S*/g)].map((word) => ({
        text: word[0],
        start: start + word.index,
        end: start + word.index + word[0].length,
      })),
    );
  pair(words(old.comments), words(now.comments), (line) => !withCode.has(line));
  return lines;
}

/** The meta of a fence, with the lines it names where they are now. */
function moveLines(meta: string, before: string, after: string, tsx: boolean): string {
  if (before === after || !/\{[\d\s,-]+\}/.test(meta)) return meta;
  const lines = follow(before, after, tsx);
  return meta.replace(/\{([\d\s,-]+)\}/g, (_, group: string) => {
    const named = new Set<number>();
    for (const range of group.split(",")) {
      const [from = 0, to = from] = range.split("-").map(Number);
      const found: number[] = [];
      for (let line = from; line <= to; line += 1) found.push(...(lines.get(line) ?? []));
      if (found.length === 0) throw new Error(`the lines ${range.trim()} have no code to follow`);
      for (let line = Math.min(...found); line <= Math.max(...found); line += 1) named.add(line);
    }
    const ranges: Array<[number, number]> = [];
    for (const line of [...named].sort((a, b) => a - b)) {
      const last = ranges.at(-1);
      if (last !== undefined && last[1] === line - 1) last[1] = line;
      else ranges.push([line, line]);
    }
    return `{${ranges.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(",")}}`;
  });
}

// ── the pages ────────────────────────────────────────────────────────────────

/** The code at `WIDTH`, and again until nothing changes: a comment that moved can move the code. */
async function fit(code: string, tsx: boolean): Promise<string> {
  let current = code;
  for (let round = 0; round < 10; round += 1) {
    const { code: formatted, errors } = await format(tsx ? "fence.tsx" : "fence.ts", current, {
      printWidth: WIDTH,
      embeddedLanguageFormatting: "off",
    });
    if (errors.length > 0) throw new Error(errors.map(({ message }) => message).join(", "));
    const next = fitComments(formatted.trimEnd(), tsx);
    if (next === current) {
      if (substance(code, tsx) !== substance(next, tsx))
        throw new Error("the code itself would change");
      return next;
    }
    current = next;
  }
  throw new Error("each round changes it again");
}

const problems: string[] = [];

async function formatPage(page: string, source: string): Promise<string> {
  const lines = source.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    out.push(line);
    const open = /^(\s*)(```(tsx|typescript|ts)\b)(.*)$/.exec(line);
    if (open === null) continue;
    const [, indent = "", tick = "", language, meta = ""] = open;
    const end = lines.findIndex((other, n) => n > i && other.trim() === "```");
    if (end === -1) continue;
    const body = lines.slice(i + 1, end);
    const code = body
      .map((text) => (text.startsWith(indent) ? text.slice(indent.length) : text))
      .join("\n");
    const tsx = language === "tsx";
    try {
      const next = await fit(code, tsx);
      // before anything of the page is replaced: it fails when a marked line has no code
      const fence = `${indent}${tick}${moveLines(meta, code, next, tsx)}`;
      out.pop();
      out.push(fence, ...next.split("\n").map((text) => (text === "" ? "" : indent + text)));
    } catch (error) {
      problems.push(`${page}:${i + 1} ${error instanceof Error ? error.message : String(error)}`);
      out.push(...body);
    }
    out.push(lines[end] ?? "");
    i = end;
  }
  return out.join("\n");
}

const pages = [
  ...(await readdir(contentDir, { recursive: true })).filter((page) => /\.mdx?$/.test(page)),
  ...AGENTS,
]
  .filter((page) => filters.length === 0 || filters.some((filter) => page.includes(filter)))
  .sort();
if (pages.length === 0) {
  console.error(`no page under src/content/docs matches: ${filters.join(", ")}`);
  process.exit(1);
}

const changed: string[] = [];
for (const page of pages) {
  const path = join(contentDir, page);
  const source = await readFile(path, "utf8");
  const next = await formatPage(relative(contentDir, path), source);
  if (next === source) continue;
  changed.push(page);
  if (!check) await writeFile(path, next);
}

if (problems.length > 0) {
  console.error(`code that cannot be formatted:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
if (check && changed.length > 0) {
  console.error(
    `the code of ${changed.length} page(s) is not formatted at ${WIDTH}:\n  ${changed.join("\n  ")}\n\nRun \`vp run @ethect/docs#format:code\`.`,
  );
  process.exit(1);
}
console.log(
  check
    ? `the code of ${pages.length} page(s) is formatted at ${WIDTH}.`
    : `${changed.length} of ${pages.length} page(s) changed.`,
);
