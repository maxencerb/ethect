/**
 * Form gate for the guides: short pages, made of steps and code, that read at a glance.
 *
 * It reads the pages under {@link GUIDES} and fails when one of them breaks a budget of
 * {@link LIMITS}, or one of these rules:
 * - a line of code is marked (`{3-5}` in the meta of its fence) only when the paragraph before the
 *   code says what the mark shows, with the word "marked": "The marked line is what sends.";
 * - the exact requests of a function (`<Requests>`) are in the reference. A guide has a picture,
 *   one sentence, and the link;
 * - no two files of a page, of any page of the site, have names that differ by case or by extension
 *   alone: `signIn.ts` and `SignIn.tsx` are one file on macOS and on Windows, or one import;
 * - no two pages of the site have the same title, and no other page has the label of a guide;
 * - the label of a guide is three words at most, and a group of guides seven pages at most.
 *
 * On every page of the site, a program that can run on a real chain pays nobody whose key is public,
 * as those of anvil's accounts are: whoever copies it with money would lose it. It leaves the
 * address to its reader, `Address.makeUnsafe("0x…")`, and says whose it is. So do the READMEs of the
 * repository and of its packages.
 *
 * A page a reader looks things up in ({@link LOOKUP}) may be longer, and may have more tables. Its
 * paragraphs and its code have the same budgets as the others.
 *
 * {@link NOT_YET} lists the pages that are older than these rules. A page that is written again
 * leaves the list: the script fails until it does.
 *
 *   bun run check:guides                   # every guide
 *   bun run check:guides guides/errors     # what a page breaks, also when it is in the list
 *   bun run check:guides --sizes           # the sizes of every guide
 *
 * It needs no build of the packages.
 */

import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { parts } from "../sidebar.mjs";

/** What a guide may have, at most. */
const LIMITS = {
  /** words a reader reads: all but the code */
  words: 700,
  /** words of one paragraph, or of one item of a list: about three lines */
  paragraph: 45,
  /** words between two blocks of code, tables aside */
  between: 60,
  /** lines of one block of code */
  lines: 40,
  tables: 2,
  rows: 8,
  lists: 3,
  items: 5,
};

const GUIDES = ["getting-started/", "guides/", "concepts/", "rpc/guides/", "walletconnect/guides/"];

/** Pages a reader looks something up in, by its name. */
const LOOKUP = new Set([
  "getting-started/bundle-size",
  "getting-started/coming-from-viem",
  "getting-started/examples",
  "guides/what-wallets-do",
  "rpc/guides/values",
]);

/** Pages older than these rules. */
const NOT_YET = new Set([
  "guides/errors",
  "guides/send-errors",
  "guides/send-once",
  "guides/simulation",
  "guides/transaction-button",
]);

const contentDir = fileURLToPath(new URL("../src/content/docs", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const args = process.argv.slice(2);
const filters = args.filter((arg) => !arg.startsWith("--"));

// ── reading a page ───────────────────────────────────────────────────────────

type Block =
  | { kind: "text"; line: number; words: number; text: string }
  | { kind: "list"; line: number; items: Array<{ line: number; words: number }> }
  | { kind: "table"; line: number; rows: number; words: number }
  | { kind: "code"; line: number; lines: number; meta: string }
  | { kind: "heading"; line: number; words: number };

/** The words of a line, without its links, its tags and its marks. */
const wordsOf = (line: string): number =>
  line
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/<[^>]*>/g, " ")
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

/** The blocks of a page, in their order. Imports, comments and tags alone on a line are none. */
function blocksOf(source: string): Block[] {
  const blocks: Block[] = [];
  const lines = source.split("\n");
  let open: Block | undefined;
  let at = lines.indexOf("---", 1) + 1;
  for (; at < lines.length; at++) {
    const line = lines[at]!.trim();
    const number = at + 1;
    const fence = /^(`{3,})\S*\s*(.*)$/.exec(line);
    if (fence) {
      const start = at;
      while (lines[++at] !== undefined && lines[at]!.trim() !== fence[1]);
      blocks.push({ kind: "code", line: number, lines: at - start - 1, meta: fence[2]! });
      open = undefined;
    } else if (line === "" || /^(import .* from |:::|\{\/\*|<\/?[\w.]+[^<]*>$)/.test(line)) {
      // a list goes on after an empty line, a paragraph does not
      if (open?.kind !== "list" || line !== "") open = undefined;
    } else if (/^#{2,6} /.test(line)) {
      blocks.push({ kind: "heading", line: number, words: wordsOf(line) });
      open = undefined;
    } else if (line.startsWith("|")) {
      if (open?.kind !== "table") {
        open = { kind: "table", line: number, rows: -2, words: 0 };
        blocks.push(open);
      }
      open.rows += 1; // the names of the columns and the line under them are no row
      open.words += /^[|\s:-]+$/.test(line) ? 0 : wordsOf(line);
    } else if (/^([-*]|\d+\.) /.test(line)) {
      if (open?.kind !== "list") {
        open = { kind: "list", line: number, items: [] };
        blocks.push(open);
      }
      open.items.push({ line: number, words: wordsOf(line) });
    } else if (open?.kind === "list" && /^\s/.test(lines[at]!)) {
      open.items.at(-1)!.words += wordsOf(line);
    } else {
      if (open?.kind !== "text") {
        open = { kind: "text", line: number, words: 0, text: "" };
        blocks.push(open);
      }
      open.words += wordsOf(line);
      open.text += `${line} `;
    }
  }
  return blocks;
}

const sum = (numbers: ReadonlyArray<number>) => numbers.reduce((total, n) => total + n, 0);

const proseOf = (block: Block): number =>
  block.kind === "text"
    ? block.words
    : block.kind === "list"
      ? sum(block.items.map(({ words }) => words))
      : 0;

const readOf = (block: Block): number =>
  block.kind === "table" || block.kind === "heading" ? block.words : proseOf(block);

/** The lines a fence marks. Those it folds (`collapse={1-8}`) are not marked. */
const marksOf = (meta: string): string | undefined =>
  /(?:^|\s)(\{[\d,\s-]+\})/.exec(meta.replace(/[\w-]+=(\{[^}]*\}|"[^"]*")/g, " "))?.[1];

/** The files a page shows, by the line of the first fence of each, and those it takes from another. */
function filesOf(source: string): Map<string, number> {
  const files = new Map<string, number>();
  source.split("\n").forEach((text, at) => {
    const meta = /^\s*`{3,}\S*\s+(.*)$/.exec(text)?.[1] ?? "";
    const title = /\btitle=(["'])(.*?)\1/.exec(meta)?.[2];
    const taken = [...meta.matchAll(/\buses=(["'])(.*?)\1/g)].flatMap((use) =>
      use[2]!.split(/[\s,]+/).map((path) => path.slice(path.lastIndexOf("/") + 1)),
    );
    for (const name of [title, ...taken])
      if (name && /^\S+\.\w+$/.test(name) && !files.has(name)) files.set(name, at + 1);
  });
  return files;
}

/** The files of a page that a reader cannot have beside each other, or cannot import apart. */
function twinsOf(slug: string, source: string): string[] {
  const found: string[] = [];
  const seen = new Map<string, string>();
  for (const [name, line] of filesOf(source)) {
    // `./savings` finds a `.ts` or a `.tsx`, and never the `Savings.sol` beside it
    const key = name.replace(/\.[mc]?[jt]sx?$/, "").toLowerCase();
    const twin = seen.get(key);
    if (twin) found.push(`${slug}.mdx:${line}  ${name} is one name with ${twin}. Rename one`);
    else seen.set(key, name);
  }
  return found;
}

// ── the budgets ──────────────────────────────────────────────────────────────

function broken(slug: string, source: string): string[] {
  const found: string[] = [];
  const say = (line: number, what: string) => found.push(`${slug}.mdx:${line}  ${what}`);
  const blocks = blocksOf(source);
  const isLookup = LOOKUP.has(slug);

  const words = sum(blocks.map(readOf));
  if (!isLookup && words > LIMITS.words)
    say(1, `${words} words, and a guide has ${LIMITS.words}. Move details to the reference`);

  const tables = blocks.filter((block) => block.kind === "table");
  if (!isLookup && tables.length > LIMITS.tables)
    say(tables[LIMITS.tables]!.line, `${tables.length} tables, and a guide has ${LIMITS.tables}`);

  const lists = blocks.filter((block) => block.kind === "list");
  if (!isLookup && lists.length > LIMITS.lists)
    say(lists[LIMITS.lists]!.line, `${lists.length} lists, and a guide has ${LIMITS.lists}`);

  let before: Block | undefined; // the last thing said before a block of code
  let since: number | undefined; // the words since the last block of code
  for (const block of blocks) {
    if (block.kind === "text" && block.words > LIMITS.paragraph)
      say(block.line, `a paragraph of ${block.words} words. Cut it, ${LIMITS.paragraph} at most`);
    if (block.kind === "list") {
      if (block.items.length > LIMITS.items)
        say(block.line, `a list of ${block.items.length} items. Keep ${LIMITS.items}`);
      for (const item of block.items)
        if (item.words > LIMITS.paragraph)
          say(item.line, `an item of ${item.words} words. Cut it, ${LIMITS.paragraph} at most`);
    }
    if (block.kind === "table" && !isLookup && block.rows > LIMITS.rows)
      say(block.line, `a table of ${block.rows} rows. Keep ${LIMITS.rows}, and link the rest`);
    if (block.kind === "code") {
      if (block.lines > LIMITS.lines)
        say(block.line, `${block.lines} lines of code. Split it in files of ${LIMITS.lines}`);
      if (!isLookup && since !== undefined && since > LIMITS.between)
        say(block.line, `${since} words since the last code. Keep ${LIMITS.between}`);
      const marks = marksOf(block.meta);
      const explained = before?.kind === "text" && /\bmarked\b/i.test(before.text);
      if (marks !== undefined && !explained)
        say(
          block.line,
          `marks ${marks} and does not say why. Take the mark away, or say before the code what "the marked lines" show`,
        );
      since = 0;
    } else {
      before = block;
      if (since !== undefined) since += proseOf(block);
    }
  }

  const requests = source.split("\n").findIndex((line) => line.trim() === "<Requests>");
  if (requests !== -1)
    say(requests + 1, "lists exact requests. Keep the picture, and link the reference for them");
  return found;
}

// ── who is paid ──────────────────────────────────────────────────────────────

/** The accounts of anvil after the first, that examples pay. */
const PUBLIC =
  /0x(70997970|3C44CdDd|90F79bf6|15d34AAf|9965507D|976EA740|14dC7996|23618e81|a0Ee7A14)\w+/i;
/** On the chain `anvil`, or from its first account: whoever has money has no key for that one. */
const LOCAL = /\banvil\b|0xf39Fd6e5/i;
/** What sends, or signs what somebody else can send. */
const SENDS =
  /\bTx\.(send|sendOnce|submit|sync)\b|\b(sendTransaction|walletSendTransaction|sendCalls|signTransaction|writeContract)\(|\bDeposit\./;

/** The programs of a page that pay an account whose key is public. A guide has files: any may. */
function givenAway(slug: string, source: string, file = `${slug}.mdx`): string[] {
  const found: string[] = [];
  for (const { 1: code, index } of source.matchAll(/^```tsx?.*\n([\s\S]*?)^```$/gm)) {
    const paid = PUBLIC.exec(code!)?.[0];
    if (paid === undefined || LOCAL.test(code!)) continue;
    if (!isGuide(slug) && !SENDS.test(code!)) continue;
    const line = source.slice(0, index).split("\n").length;
    found.push(
      `${file}:${line}  pays ${paid}, whose key is public. Write Address.makeUnsafe("0x…"), and whose it is`,
    );
  }
  return found;
}

// ── the names ────────────────────────────────────────────────────────────────

interface Row {
  readonly label: string;
  readonly slug: string;
}

const isGuide = (slug: string) => GUIDES.some((root) => slug.startsWith(root));

/** Every page under an entry of the sidebar. */
function rowsOf(entry: unknown): Row[] {
  if (typeof entry !== "object" || entry === null) return [];
  if ("slug" in entry) return [entry as Row];
  return "items" in entry && Array.isArray(entry.items) ? entry.items.flatMap(rowsOf) : [];
}

function namesBroken(titles: ReadonlyMap<string, string>): string[] {
  const found: string[] = [];
  const rows = parts.flatMap((part) => part.groups.flatMap(rowsOf));
  for (const { label, slug } of rows) {
    if (!isGuide(slug)) continue;
    const words = label.split(/\s+/).filter((word) => !/^(a|an|the)$/i.test(word));
    if (words.length > 3)
      found.push(`sidebar.mjs  "${label}" has ${words.length} words. Three at most`);
    const twin = rows.find(
      (row) => row.slug !== slug && row.label.toLowerCase() === label.toLowerCase(),
    );
    if (twin) found.push(`sidebar.mjs  "${label}" is ${slug} and ${twin.slug}. Rename one`);
  }
  for (const { groups } of parts)
    for (const group of groups) {
      const guides = rowsOf(group).filter(({ slug }) => isGuide(slug));
      if (guides.length > 7) {
        const { label } = group as { label: string };
        found.push(`sidebar.mjs  "${label}" has ${guides.length} guides. Seven at most`);
      }
    }
  const byTitle = new Map<string, string>();
  for (const [slug, title] of titles) {
    const twin = byTitle.get(title);
    if (twin) found.push(`${slug}.mdx  has the title of ${twin}.mdx, "${title}". Change one`);
    byTitle.set(title, slug);
  }
  return found;
}

// ── running it ───────────────────────────────────────────────────────────────

const files = (await readdir(contentDir, { recursive: true }))
  .filter((file) => file.endsWith(".mdx"))
  .map((file) => relative(contentDir, join(contentDir, file)))
  .sort();
const pages = new Map<string, string>();
for (const file of files)
  pages.set(file.replace(/(\/index)?\.mdx$/, ""), await readFile(join(contentDir, file), "utf8"));

const guides = [...pages].filter(
  ([slug]) => isGuide(slug) && (filters.length === 0 || filters.some((f) => slug.includes(f))),
);

if (args.includes("--sizes")) {
  for (const [slug, source] of guides) {
    const blocks = blocksOf(source);
    const code = blocks.filter((block) => block.kind === "code");
    const count = (kind: Block["kind"]) => blocks.filter((block) => block.kind === kind).length;
    console.log(
      `${String(sum(blocks.map(readOf))).padStart(5)} words  ${String(code.length).padStart(2)} blocks  ` +
        `${String(Math.max(0, ...code.map(({ lines }) => lines))).padStart(3)} lines in the longest  ` +
        `${count("table")} tables  ${count("list")} lists  ${slug}`,
    );
  }
  process.exit(0);
}

const problems: string[] = [];
if (filters.length === 0) {
  problems.push(
    ...namesBroken(
      new Map(
        [...pages].map(([slug, source]) => [slug, /^title: (.*)$/m.exec(source)?.[1] ?? slug]),
      ),
    ),
  );
  for (const slug of NOT_YET)
    if (!pages.has(slug))
      problems.push(`check-guides.ts  NOT_YET has ${slug}, and no page is there`);
}
for (const [slug, source] of pages)
  if (filters.length === 0 || filters.some((filter) => slug.includes(filter)))
    problems.push(...givenAway(slug, source));
if (filters.length === 0)
  for (const readme of ["README.md", "packages/core/README.md", "packages/walletconnect/README.md"])
    problems.push(...givenAway(readme, await readFile(join(repoRoot, readme), "utf8"), readme));
for (const [slug, source] of guides) {
  const found = [...broken(slug, source), ...twinsOf(slug, source)];
  if (!NOT_YET.has(slug) || filters.length > 0) problems.push(...found);
  else if (found.length === 0)
    problems.push(`${slug}.mdx  keeps every rule now. Take it out of NOT_YET in check-guides.ts`);
}

if (problems.length > 0) {
  console.error(`${problems.join("\n")}\n\n${problems.length} to fix, for the form of the guides.`);
  process.exit(1);
}
const waiting = guides.filter(([slug]) => NOT_YET.has(slug)).length;
console.log(`${guides.length - waiting} guide(s) keep the form, ${waiting} to write again.`);
