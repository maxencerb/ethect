/*! Ported from @adraffy/ens-normalize, MIT License, Copyright (c) 2021 Andrew Raffensperger: the notice is in normalize.ts. */
/**
 * The rules of ENSIP-15, read from `data.ts` the first time a name is
 * normalised: what each character is, the scripts, the characters confused
 * across scripts, and the emoji sequences. A port of `init` in `src/lib.js` of
 * the reference implementation.
 */
import { fenced, rules as table } from "./data.ts";
import {
  readMapped,
  readSequences,
  readSorted,
  readSortedArrays,
  readWhile,
  reader,
} from "./decoder.ts";
import { nfd } from "./forms.ts";
import { once } from "./once.ts";

/** The variation selector that asks for an emoji to be drawn as one. A normalised name has none. */
export const FE0F = 0xfe0f;

/** A script, or several that are written together, such as Japanese. */
export interface Group {
  /** `Latin`, or `Restricted[Cher]` for a script that mixes with no other. */
  readonly name: string;
  readonly primary: ReadonlySet<number>;
  readonly secondary: ReadonlySet<number>;
  /** Whether its non-spacing marks are counted: a script that needs many is not. */
  readonly countsMarks: boolean;
}

/** Characters of several scripts that look the same. */
interface Whole {
  readonly members: Array<number>;
  /** For each member, the scripts that have a look-alike of it and do not have it. */
  readonly lookAlikes: Map<number, ReadonlySet<Group>>;
}

/** A node of the tree of emoji sequences, by code point. */
export interface EmojiNode {
  readonly next: Map<number, EmojiNode>;
  /** The sequence that ends here, fully qualified. */
  emoji?: ReadonlyArray<number>;
}

/** Whether a script has a character. */
export const has = (group: Group, codePoint: number): boolean =>
  group.primary.has(codePoint) || group.secondary.has(codePoint);

const compareSequences = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): number => {
  let order = a.length - b.length;
  for (let i = 0; order === 0 && i < a.length; i++) order = a[i]! - b[i]!;
  return order;
};

/** The tree of the emoji sequences, in which the selector FE0F may be left out wherever it is. */
const emojiTree = (sequences: ReadonlyArray<ReadonlyArray<number>>): EmojiNode => {
  const root: EmojiNode = { next: new Map() };
  const childOf = (node: EmojiNode, codePoint: number): EmojiNode => {
    const child = node.next.get(codePoint) ?? { next: new Map() };
    node.next.set(codePoint, child);
    return child;
  };
  for (const sequence of sequences) {
    let nodes = [root];
    for (const codePoint of sequence) {
      const children = nodes.map((node) => childOf(node, codePoint));
      // with the selector, and without it
      nodes = codePoint === FE0F ? [...nodes, ...children] : children;
    }
    for (const node of nodes) node.emoji = sequence;
  }
  return root;
};

export const rules = once(() => {
  const next = reader(table);
  const sorted = () => readSorted(next);
  const set = () => new Set(sorted());

  /** What a character is replaced with. */
  const mapped = new Map(readMapped(next));
  /** The characters that are dropped. */
  const ignored = set();
  const marks = sorted();
  /** The non-spacing marks, which are counted. */
  const nonSpacing = new Set(sorted().map((index) => marks[index]!));
  /** Every combining mark. */
  const combining = new Set(marks);
  /** The characters a message does not print: it writes their code point. */
  const escaped = set();
  // the characters that may change under NFC: the reference needs them to explain a name, not to normalise it
  sorted();

  const chunks = readSortedArrays(next);
  const unrestricted = next();
  const codePoints = () => {
    const all = new Set<number>();
    for (const index of sorted()) for (const codePoint of chunks[index]!) all.add(codePoint);
    for (const codePoint of sorted()) all.add(codePoint);
    return all;
  };
  /** The scripts: those that mix first, in the order a mixture is reported in. */
  const groups = readWhile((index): Group | undefined => {
    // a name is written as the places of its letters in the alphabet
    const letters = readWhile(next).map((letter) => letter + 0x60);
    if (letters.length === 0) return undefined;
    letters[0]! -= 32;
    const name = String.fromCodePoint(...letters);
    return {
      name: index >= unrestricted ? `Restricted[${name}]` : name,
      primary: codePoints(),
      secondary: codePoints(),
      countsMarks: !next(),
    };
  });

  // The confusables: every member, sorted, each with how far back the last member of its set is.
  const wholeValid = set();
  /** For a character with look-alikes, its set. For one that belongs to one script and has none, `"unique"`. */
  const wholes = new Map<number, Whole | "unique">();
  const members = [...sorted(), ...wholeValid].sort((a, b) => a - b);
  const wholeAt: Array<Whole> = [];
  members.forEach((codePoint, index) => {
    const back = next();
    const whole: Whole = back ? wholeAt[index - back]! : { members: [], lookAlikes: new Map() };
    wholeAt[index] = whole;
    whole.members.push(codePoint);
    if (!wholeValid.has(codePoint)) wholes.set(codePoint, whole);
  });
  for (const whole of new Set(wholes.values())) {
    if (whole === "unique") continue;
    // the members a set of scripts shares are one extent
    const extents: Array<{ readonly groups: Set<Group>; readonly members: Array<number> }> = [];
    for (const codePoint of whole.members) {
      const having = groups.filter((group) => has(group, codePoint));
      let extent = extents.find((other) => having.some((group) => other.groups.has(group)));
      if (!extent) extents.push((extent = { groups: new Set(), members: [] }));
      extent.members.push(codePoint);
      for (const group of having) extent.groups.add(group);
    }
    const every = extents.flatMap((extent) => [...extent.groups]);
    for (const extent of extents) {
      const others = new Set(every.filter((group) => !extent.groups.has(group)));
      for (const codePoint of extent.members) whole.lookAlikes.set(codePoint, others);
    }
  }

  /** The characters of at least one script. */
  const valid = new Set<number>();
  const inSeveral = new Set<number>();
  for (const group of groups) {
    for (const list of [group.primary, group.secondary]) {
      for (const codePoint of list) (valid.has(codePoint) ? inSeveral : valid).add(codePoint);
    }
  }
  for (const codePoint of valid) {
    if (!wholes.has(codePoint) && !inSeveral.has(codePoint)) wholes.set(codePoint, "unique");
  }
  // and what they decompose to
  for (const codePoint of nfd([...valid])) valid.add(codePoint);

  const emoji = emojiTree(readSequences(next).sort(compareSequences));
  return {
    mapped,
    ignored,
    combining,
    nonSpacing,
    escaped,
    groups,
    wholes,
    valid,
    emoji,
    /** The characters allowed only between two others, with the name a message gives each. */
    fenced: new Map(fenced),
  };
});
