/**
 * Writes the tables that normalising an ENS name takes, from the data files of ENSIP-15.
 *
 *   vpx packages/core/scripts/ens-data.ts            writes src/ens/normalize/data.ts
 *   vpx packages/core/scripts/ens-data.ts --fetch    downloads the data files again, first
 *
 * ENSIP-15 is two files: `spec.json`, its rules, and `nf.json`, the Unicode normalisation
 * forms. They are kept compressed in `test/fixtures/ens/ensip15/`, beside the two files of
 * tests the specification comes with, as the reference implementation publishes them
 * (`source` below says where and at which commit). Each is checked against its SHA-256.
 *
 * The tables are written as the lists of small numbers the reference implementation makes of
 * them: a port of its `src/make.js`. It then compresses the numbers itself. Here they are
 * written out, in one or a few characters each: a page is served compressed, and gzip makes the
 * numbers smaller than it makes bytes that are compressed already.
 *
 * `asReference` compresses the same numbers as the reference does, a port of `src/encoder.js`,
 * for `test/ens/normalize/data.test.ts`: byte for byte, they are what `@adraffy/ens-normalize`
 * ships.
 *
 * What it writes is checked in, and the same test writes it again and compares.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

/** Where the data files come from: the reference implementation of ENSIP-15, at its release 1.11.1. */
export const source = {
  repository: "https://github.com/adraffy/ens-normalize.js",
  raw: "https://raw.githubusercontent.com/adraffy/ens-normalize.js",
  version: "1.11.1",
  commit: "19daa8507f95d9432fcf1e59c9ac76131630c6da",
  files: {
    "spec.json": {
      path: "derive/output/spec.json",
      sha256: "4febc8f5d285cbf80d2320fb0c1777ac25e378eb72910c34ec963d0a4e319c84",
    },
    "nf.json": {
      path: "derive/output/nf.json",
      sha256: "9a9818b74d3698f97a8920b156cd672cec218b477dc6d5c342e74f4ca16ac225",
    },
    "tests.json": {
      path: "validate/tests.json",
      sha256: "7b20fb69f190c07f8b59ff30aea4efcdc0fa592667ff1f7a2a1f7122743d089d",
    },
    "nf-tests.json": {
      path: "derive/output/nf-tests.json",
      sha256: "bd3bd94a831c2461c045424223b7057975336bfd83394bd455eefa0f0f472479",
    },
  },
} as const;

type File = keyof typeof source.files;

const fixtures = new URL("../test/fixtures/ens/ensip15/", import.meta.url);
const output = "src/ens/normalize/data.ts";

/** The bytes of a data file, refused when they are not the ones `source` names. */
const verified = (file: File, bytes: Uint8Array): Uint8Array => {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== source.files[file].sha256) {
    throw new Error(`${file} is not the file of ${source.commit}: its SHA-256 is ${sha256}`);
  }
  return bytes;
};

/** A data file of ENSIP-15, read from the fixtures. */
export const read = <A = unknown>(file: File): A =>
  JSON.parse(
    new TextDecoder().decode(
      verified(file, gunzipSync(readFileSync(new URL(`${file}.gz`, fixtures)))),
    ),
  ) as A;

/** Downloads the data files at the commit `source` names, and keeps them compressed. */
const fetchAll = async (): Promise<void> => {
  for (const [file, { path }] of Object.entries(source.files)) {
    const response = await fetch(`${source.raw}/${source.commit}/${path}`);
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    const bytes = verified(file as File, new Uint8Array(await response.arrayBuffer()));
    writeFileSync(new URL(`${file}.gz`, fixtures), gzipSync(bytes, { level: 9 }));
    console.log(`fetched ${file}`);
  }
};

// --- The rules and the forms, as the specification writes them ---

/** A code point and what stands for it. */
type Mapping = readonly [codePoint: number, replacement: ReadonlyArray<number>];

interface Group {
  readonly name: string;
  readonly restricted?: boolean;
  readonly primary: ReadonlyArray<number>;
  readonly secondary: ReadonlyArray<number>;
  /** A list when the script names the marks it allows. No script does, today. */
  readonly cm: ReadonlyArray<unknown> | number;
}

interface Whole {
  readonly valid: ReadonlyArray<number>;
  readonly confused: ReadonlyArray<number>;
}

interface Spec {
  readonly unicode: string;
  readonly emoji: ReadonlyArray<ReadonlyArray<number>>;
  readonly ignored: ReadonlyArray<number>;
  readonly mapped: ReadonlyArray<Mapping>;
  readonly fenced: ReadonlyArray<readonly [codePoint: number, name: string]>;
  readonly wholes: ReadonlyArray<Whole>;
  readonly cm: ReadonlyArray<number>;
  readonly nsm: ReadonlyArray<number>;
  readonly nsm_max: number;
  readonly escape: ReadonlyArray<number>;
  readonly groups: ReadonlyArray<Group>;
  readonly nfc_check: ReadonlyArray<number>;
}

interface Forms {
  readonly ranks: ReadonlyArray<ReadonlyArray<number>>;
  readonly exclusions: ReadonlyArray<number>;
  readonly decomp: ReadonlyArray<Mapping>;
  readonly qc: ReadonlyArray<number>;
}

// --- Lists as small numbers ---

/** The numbers a table is written as, before they are compressed. */
type Symbols = Array<number>;

const ascending = (a: number, b: number) => a - b;

/** Shorter first, then by the first number that differs. */
const compareRows = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): number => {
  let order = a.length - b.length;
  for (let i = 0; order === 0 && i < a.length; i++) order = a[i]! - b[i]!;
  return order;
};

/** A number of either sign as a positive one: 0, -1, 1, -2… are 0, 1, 2, 3… */
const signed = (value: number): number => (value < 0 ? ~(value << 1) : value << 1);

/** A set of numbers, as runs of consecutive ones: each a gap from the last run, then a length. */
const writeSet = (out: Symbols, values: Iterable<number>): void => {
  const sorted = [...new Set(values)].sort(ascending);
  let previous = 0;
  for (let start = 0; start < sorted.length;) {
    let end = start + 1;
    while (end < sorted.length && sorted[end]! - sorted[end - 1]! === 1) end++;
    out.push(sorted[start]! - previous, end - start);
    previous = sorted[end - 1]! + 2;
    start = end;
  }
  out.push(0, 0);
};

/** Rows of equal length, column by column, each number as its difference from the one above. */
const writeColumns = (out: Symbols, rows: ReadonlyArray<ReadonlyArray<number>>): void => {
  for (let column = 0; column < (rows[0]?.length ?? 0); column++) {
    let previous = 0;
    for (const row of rows) {
      out.push(signed(row[column]! - previous));
      previous = row[column]!;
    }
  }
};

/** A run of mappings that go up together: `x → ys`, `x + dx → ys + dy`, and so on. */
type Run = readonly [x: number, length: number, ys: ReadonlyArray<number>];

/** The runs of at least two mappings among `rows`, which are sorted, and the mappings in no run. */
const splitRuns = (rows: ReadonlyArray<Mapping>, dx: number, dy: number) => {
  const used = rows.map(() => false);
  const runs: Array<Run> = [];
  rows.forEach(([x0, ys0], first) => {
    if (used[first]) return;
    const members = [first];
    next: for (let index = first + 1; index < rows.length; index++) {
      if (used[index]) continue;
      const [x, ys] = rows[index]!;
      const expected = x0 + members.length * dx;
      if (x < expected) continue;
      if (x > expected) break;
      for (let k = 0; k < ys0.length; k++) {
        if (ys0[k]! + members.length * dy !== ys[k]) continue next;
      }
      members.push(index);
    }
    if (members.length === 1) return;
    for (const member of members) used[member] = true;
    runs.push([x0, members.length, ys0]);
  });
  return { runs, rest: rows.filter((_, index) => !used[index]) };
};

/** The shapes of run to look for: mappings to `width` code points, going up by `dx` and `dy`. */
type Shape = readonly [width: number, dx: number, dy: number];

/** Mappings, by the length of what they map to: the runs of each shape first, then the rest. */
const writeMapped = (
  out: Symbols,
  shapes: ReadonlyArray<Shape>,
  mapped: ReadonlyArray<Mapping>,
): void => {
  const byWidth = new Map<number, ReadonlyArray<Mapping>>();
  for (const width of [...new Set(mapped.map(([, ys]) => ys.length))].sort(ascending)) {
    byWidth.set(
      width,
      mapped.filter(([, ys]) => ys.length === width).sort(([a], [b]) => a - b),
    );
  }
  for (const [width, dx, dy] of shapes) {
    const { runs, rest } = splitRuns(byWidth.get(width) ?? [], dx, dy);
    if (runs.length === 0) continue;
    byWidth.set(width, rest);
    out.push(width, dx - 1, dy, ...runs.map(([, length]) => length), 0);
    writeColumns(out, runs.map(([x, , ys]) => [x, ...ys]).sort(compareRows));
  }
  out.push(0);
  for (const [width, rows] of byWidth) {
    if (rows.length === 0) continue;
    out.push(1 + width, rows.length - 1);
    writeColumns(out, rows.map(([x, ys]) => [x, ...ys]).sort(compareRows));
  }
  out.push(0);
};

// --- Emoji as a tree ---

/**
 * A node of the tree of emoji sequences. Its branches are an object, as in the reference:
 * the order of an object's keys is the order the tree is written in.
 */
interface Node {
  branches: { [codePoints: string]: Node };
  /** A sequence ends here. */
  valid?: boolean;
  /** A skin tone modifier led here: it is remembered. */
  save_mod?: boolean;
  /** A second modifier led here: it must not be the one remembered. */
  check_mod?: boolean;
}

/** The skin tone modifiers, 1F3FB to 1F3FF. */
const modifiers = new Set(["127995", "127996", "127997", "127998", "127999"]);

const walk = (
  node: Node,
  visit: (node: Node, path: ReadonlyArray<readonly [string, Node]>) => void,
  path: ReadonlyArray<readonly [string, Node]> = [],
): void => {
  visit(node, path);
  for (const [key, child] of Object.entries(node.branches)) {
    walk(child, visit, [...path, [key, child]]);
  }
};

/** Makes one node of the nodes that are written the same. */
const shareNodes = (node: Node, seen: Map<string, Node> = new Map()): void => {
  for (const [key, child] of Object.entries(node.branches)) {
    shareNodes(child, seen);
    const written = JSON.stringify(child);
    const same = seen.get(written);
    if (same) node.branches[key] = same;
    else seen.set(written, child);
  }
};

/** Makes one branch of the branches that lead to the same node. */
const shareBranches = (node: Node): void => {
  let entries = Object.entries(node.branches);
  const branches: Node["branches"] = {};
  node.branches = branches;
  while (entries.length > 0) {
    const [key, child] = entries.pop()!;
    const same = entries.filter(([, other]) => other === child).map(([other]) => other);
    branches[[...same, key].sort().join()] = child;
    entries = entries.filter(([, other]) => other !== child);
    shareBranches(child);
  }
};

/** The tree of the emoji sequences, as small as it gets. */
const emojiTree = (sequences: ReadonlyArray<ReadonlyArray<number>>): Node => {
  const root: Node = { branches: {} };
  for (const sequence of sequences) {
    let node = root;
    for (const codePoint of sequence) node = node.branches[codePoint] ??= { branches: {} };
    node.valid = true;
  }
  // Some sequences hold two modifiers that must differ: a node then has four of the five as
  // branches. With the first modifier remembered, the missing branch can be added, and the
  // five become one.
  walk(root, (node, path) => {
    const keys = Object.keys(node.branches);
    if (keys.length !== modifiers.size - 1 || !keys.every((key) => modifiers.has(key))) return;
    const earlier = path.filter(([key]) => modifiers.has(key));
    if (earlier.length === 0) return;
    for (const modifier of modifiers) {
      if (node.branches[modifier]) continue;
      node.branches[modifier] = node.branches[keys[0]!]!;
      break;
    }
    earlier.at(-1)![1].save_mod = true;
    for (const child of Object.values(node.branches)) child.check_mod = true;
  });
  shareNodes(root);
  shareBranches(root);
  return root;
};

const writeTree = (out: Symbols, node: Node, indexOf: ReadonlyMap<number, number>): void => {
  out.push(Number(!!node.valid) | (Number(!!node.save_mod) << 1) | (Number(!!node.check_mod) << 2));
  for (const [keys, child] of Object.entries(node.branches)) {
    writeSet(
      out,
      keys.split(",").map((key) => indexOf.get(Number(key))!),
    );
    writeTree(out, child, indexOf);
  }
  writeSet(out, []);
};

// --- Scripts share most of their characters ---

/** The large sets of code points that several lists have in common, to write each once. */
const sharedChunks = (
  lists: ReadonlyArray<ReadonlyArray<number>>,
  minOverlap: number,
  minSize: number,
): ReadonlyArray<ReadonlyArray<number>> => {
  const seen = new Set<number>();
  const shared = new Set<number>();
  for (const list of lists) for (const item of list) (seen.has(item) ? shared : seen).add(item);
  const chunks: Array<ReadonlyArray<number>> = [];
  let rest = lists;
  for (;;) {
    rest = rest
      .map((list) => list.filter((item) => shared.has(item)))
      .filter((list) => list.length > 0);
    if (rest.length <= 1) return chunks;
    const sorted = [...rest].sort((a, b) => b.length - a.length);
    const sharing = [0];
    let common = new Set(sorted[0]);
    for (let index = 1; index < sorted.length; index++) {
      const overlap = sorted[index]!.filter((item) => common.has(item));
      if (overlap.length / common.size >= minOverlap) {
        common = new Set(overlap);
        sharing.push(index);
      }
    }
    for (const index of sharing) sorted[index] = sorted[index]!.filter((item) => !common.has(item));
    if (common.size >= minSize) chunks.push([...common]);
    rest = sorted;
  }
};

// --- The two tables ---

/**
 * The rules: mappings, ignored and marked characters, scripts, confusables, emoji. With `checks`,
 * also the characters that may change under NFC, as the reference has them: it needs them to
 * explain a name, and nothing here reads them.
 */
const ruleSymbols = (spec: Spec, checks: boolean): Symbols => {
  if (spec.emoji.some((sequence) => sequence.length < 2)) {
    throw new Error("an emoji of one code point: the reference has no such case to read");
  }
  if (spec.groups.some((group) => Array.isArray(group.cm) && group.cm.length > 0)) {
    throw new Error("a script that lists its marks: the reference has no such case to read");
  }
  const out: Symbols = [];
  writeMapped(
    out,
    [
      [1, 1, 0], // neighbours that map to one character
      [2, 1, 0],
      [1, 1, 1], // an alphabet
      [1, 2, 2], // an alphabet with its capitals in between
    ],
    spec.mapped,
  );
  writeSet(out, spec.ignored);
  writeSet(out, spec.cm);
  writeSet(
    out,
    spec.nsm.map((mark) => spec.cm.indexOf(mark)),
  );
  writeSet(out, spec.escape);
  if (checks) writeSet(out, spec.nfc_check);

  const chunks = sharedChunks(
    spec.groups.flatMap((group) => [group.primary, group.secondary]),
    0.9,
    256,
  );
  for (const chunk of chunks) writeSet(out, chunk);
  writeSet(out, []);
  out.push(spec.groups.filter((group) => !group.restricted).length);
  for (const group of spec.groups) {
    // a name is letters: each is written as its place in the alphabet
    const letters = Array.from(group.name.toLowerCase(), (letter) => letter.codePointAt(0)!);
    out.push(...letters.map((letter) => letter - 0x60), 0);
    for (const list of [group.primary, group.secondary]) {
      const left = new Set(list);
      const parts: Array<number> = [];
      chunks.forEach((chunk, index) => {
        if (!chunk.every((item) => left.has(item))) return;
        parts.push(index);
        for (const item of chunk) left.delete(item);
      });
      writeSet(out, parts);
      writeSet(out, left);
    }
    out.push(Number(Array.isArray(group.cm)));
  }
  out.push(0);

  // Confusables: every character once, sorted, each with how far back the last one of its
  // set is. Two sets say which are valid and which are confused.
  const members = spec.wholes
    .flatMap((whole) => [
      ...whole.valid.map((codePoint) => ({ codePoint, whole, valid: true })),
      ...whole.confused.map((codePoint) => ({ codePoint, whole, valid: false })),
    ])
    .sort((a, b) => a.codePoint - b.codePoint);
  writeSet(
    out,
    members.filter((member) => member.valid).map((member) => member.codePoint),
  );
  writeSet(
    out,
    members.filter((member) => !member.valid).map((member) => member.codePoint),
  );
  const last = new Map<Whole, number>();
  members.forEach(({ whole }, index) => {
    const previous = last.get(whole);
    out.push(previous === undefined ? 0 : index - previous);
    last.set(whole, index);
  });

  const inEmoji = [...new Set(spec.emoji.flat())].sort(ascending);
  writeSet(out, inEmoji);
  writeTree(
    out,
    emojiTree(spec.emoji),
    new Map(inEmoji.map((codePoint, index) => [codePoint, index])),
  );
  return out;
};

/**
 * The normalisation forms: combining classes, exclusions, decompositions. With `checks`, also the
 * quick checks, which the reference has at the end of its table and nothing here reads.
 */
const formSymbols = (forms: Forms, checks: boolean): Symbols => {
  const out: Symbols = [];
  for (const rank of forms.ranks) writeSet(out, rank);
  writeSet(out, []);
  writeSet(out, forms.exclusions);
  writeMapped(
    out,
    [
      [1, 1, 0],
      [1, 1, 1],
    ],
    forms.decomp,
  );
  if (checks) writeSet(out, forms.qc);
  return out;
};

// --- Numbers as text ---

/**
 * Numbers as text: the five bits of a digit in each character, the largest digit first. The last
 * digit of a number is one of the 32 characters from `]`, those before it of the 32 from `#`.
 * None is a quote or a backslash. `reader` in `src/ens/normalize/decoder.ts` reads them.
 */
const written = (numbers: ReadonlyArray<number>): string =>
  numbers
    .map((number) => {
      let text = String.fromCharCode(93 + (number & 31));
      for (let rest = number >>> 5; rest > 0; rest >>>= 5) {
        text = String.fromCharCode(35 + (rest & 31)) + text;
      }
      return text;
    })
    .join("");

// --- Numbers as the reference compresses them ---

const BITS = 31;
const FULL = 2 ** BITS;
const HALF = FULL >>> 1;
const QUARTER = HALF >> 1;
const MASK = FULL - 1;

/**
 * Compresses numbers with an arithmetic coder. The numbers below `linear` are each a symbol
 * of their own. A larger one is one of three symbols, for one, two or three bytes, and its
 * bytes are written apart.
 */
const compress = (numbers: ReadonlyArray<number>, linear: number): Array<number> => {
  const payload: Array<number> = [];
  const symbols = numbers.map((number) => {
    if (number < linear) return number + 1;
    let rest = number - linear;
    if (rest < 0x100) {
      payload.push(rest);
      return linear + 1;
    }
    rest -= 0x100;
    if (rest < 0x10000) {
      payload.push(rest >> 8, rest & 0xff);
      return linear + 2;
    }
    rest -= 0x10000;
    payload.push(rest >> 16, (rest >> 8) & 0xff, rest & 0xff);
    return linear + 3;
  });
  symbols.push(0); // the end
  // how often each symbol comes, never zero, and the same summed
  const counts = Array.from({ length: linear + 4 }, () => 0);
  for (const symbol of symbols) counts[symbol]!++;
  const frequencies = counts.map((count) => Math.max(1, count));
  const sums = [0];
  let total = 0;
  for (const frequency of frequencies) sums.push((total += frequency));

  let low = 0;
  let range = FULL;
  let underflow = 0;
  const bits: Array<number> = [];
  for (const symbol of symbols) {
    let a = low + Math.floor((range * sums[symbol]!) / total);
    let b = low + Math.floor((range * sums[symbol + 1]!) / total) - 1;
    while (((a ^ b) & HALF) === 0) {
      const bit = a >>> (BITS - 1);
      bits.push(bit);
      for (; underflow > 0; underflow--) bits.push(bit ^ 1);
      a = (a << 1) & MASK;
      b = ((b << 1) & MASK) | 1;
    }
    while (a & ~b & QUARTER) {
      underflow++;
      a = (a << 1) ^ HALF;
      b = ((b ^ HALF) << 1) | HALF | 1;
    }
    low = a;
    range = 1 + b - a;
  }
  bits.push(1);
  while (bits.length & 7) bits.push(0);
  const bytes: Array<number> = [];
  for (let index = 0; index < bits.length; index += 8) {
    bytes.push(bits.slice(index, index + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  }
  // the header: how many symbols, how often each but the first, how long the payload
  const header = [frequencies.length, ...frequencies.slice(1), payload.length];
  return [...header.flatMap((count) => [count >> 8, count & 0xff]), ...payload, ...bytes];
};

/** The most symbols a number can be one of. The reference looks no further. */
const MAX_LINEAR = 128;

/** A table as the reference ships it: compressed with the split that makes it shortest, in base64. */
const packed = (numbers: ReadonlyArray<number>): string => {
  let best: Array<number> | undefined;
  for (let linear = 0; linear <= MAX_LINEAR; linear++) {
    const bytes = compress(numbers, linear);
    if (best === undefined || bytes.length < best.length) best = bytes;
  }
  return Buffer.from(best!).toString("base64").replace(/=+$/, "");
};

/** The two tables of the reference implementation, from the data files in the fixtures. */
export const asReference = () => ({
  rules: packed(ruleSymbols(read<Spec>("spec.json"), true)),
  forms: packed(formSymbols(read<Forms>("nf.json"), true)),
});

// --- The module ---

/** A module to write: its path from the package, and what it holds. */
export interface Module {
  readonly path: string;
  readonly content: string;
}

/** The module that holds the tables, from the data files in the fixtures. */
export const generate = (): Module => {
  const spec = read<Spec>("spec.json");
  const fenced = spec.fenced.map(
    ([codePoint, name]) => `  [${codePoint}, ${JSON.stringify(name)}],\n`,
  );
  return {
    path: output,
    content: [
      `// Written by scripts/ens-data.ts from the data files of ENSIP-15: spec.json and nf.json of\n`,
      `// ${source.repository} at ${source.version} (${source.commit}).\n`,
      `// Unicode ${spec.unicode.split(" ")[0]}. Do not edit: run the script again.\n\n`,
      `/**\n * The rules of ENSIP-15: what each character is mapped to, the ignored ones, the combining\n * marks, the scripts, the characters confused across scripts, and the emoji sequences.\n */\n`,
      `export const rules =\n  "${written(ruleSymbols(spec, false))}";\n\n`,
      `/**\n * The Unicode normalisation forms: combining classes, composition exclusions and\n * decompositions.\n */\n`,
      `export const forms =\n  "${written(formSymbols(read<Forms>("nf.json"), false))}";\n\n`,
      `/** The characters allowed only between two others, each with the name a failure gives it. */\n`,
      `export const fenced: ReadonlyArray<readonly [codePoint: number, name: string]> = [\n${fenced.join("")}];\n\n`,
      `/** How many non-spacing marks may follow one another. */\n`,
      `export const maxMarks = ${spec.nsm_max};\n`,
    ].join(""),
  };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--fetch")) await fetchAll();
  const { path, content } = generate();
  writeFileSync(new URL(`../${path}`, import.meta.url), content);
  console.log(`wrote ${path}`);
}
