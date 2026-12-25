/*! Ported from @adraffy/ens-normalize, MIT License, Copyright (c) 2021 Andrew Raffensperger: the notice is in normalize.ts. */
/**
 * The Unicode normalisation forms NFC and NFD (UAX #15), on code points.
 *
 * `String.prototype.normalize` is not used: its Unicode version is the one of
 * the runtime, and a name must normalise the same everywhere. The tables are
 * those of the Unicode version ENSIP-15 is pinned to. A port of `src/nf.js` of
 * the reference implementation.
 */
import { forms } from "./data.ts";
import { readMapped, readSorted, readSortedArrays, reader } from "./decoder.ts";
import { once } from "./once.ts";

// Hangul syllables are composed and decomposed by arithmetic (Unicode, chapter 3.12).
const S0 = 0xac00;
const L0 = 0x1100;
const V0 = 0x1161;
const T0 = 0x11a7;
const L_COUNT = 19;
const V_COUNT = 21;
const T_COUNT = 28;
const N_COUNT = V_COUNT * T_COUNT;
const S_COUNT = L_COUNT * N_COUNT;
const S1 = S0 + S_COUNT;
const L1 = L0 + L_COUNT;
const V1 = V0 + V_COUNT;
const T1 = T0 + T_COUNT;

const isHangul = (codePoint: number): boolean => codePoint >= S0 && codePoint < S1;

// A code point is sorted with its combining class in the eight bits above it.
const classOf = (packed: number): number => (packed >> 24) & 0xff;
const codePointOf = (packed: number): number => packed & 0xffffff;

const tables = once(() => {
  const next = reader(forms);
  /** The combining class of each code point that has one, already shifted above it. */
  const classes = new Map(
    readSortedArrays(next).flatMap((codePoints, index) =>
      codePoints.map((codePoint) => [codePoint, (index + 1) << 24] as const),
    ),
  );
  const exclusions = new Set(readSorted(next));
  /** What a code point decomposes to, last code point first. */
  const decompositions = new Map<number, ReadonlyArray<number>>();
  /** The code point two others compose to: by the first, then by the second. */
  const compositions = new Map<number, Map<number, number>>();
  for (const [codePoint, parts] of readMapped(next)) {
    const [first, second] = parts;
    if (!exclusions.has(codePoint) && parts.length === 2) {
      const bySecond = compositions.get(first!) ?? new Map<number, number>();
      compositions.set(first!, bySecond.set(second!, codePoint));
    }
    decompositions.set(codePoint, parts.reverse());
  }
  return { classes, decompositions, compositions };
});

/** The code point `a` and `b` compose to, or -1. */
const composed = (a: number, b: number): number => {
  if (a >= L0 && a < L1 && b >= V0 && b < V1) {
    return S0 + (a - L0) * N_COUNT + (b - V0) * T_COUNT;
  }
  if (isHangul(a) && b > T0 && b < T1 && (a - S0) % T_COUNT === 0) return a + (b - T0);
  return tables().compositions.get(a)?.get(b) ?? -1;
};

/** The canonical decomposition, each code point with its combining class above it. */
const decompose = (codePoints: ReadonlyArray<number>): Array<number> => {
  const { classes, decompositions } = tables();
  const packed: Array<number> = [];
  const pending: Array<number> = [];
  let reorder = false;
  const add = (codePoint: number) => {
    const combining = classes.get(codePoint);
    if (combining) reorder = true;
    packed.push(codePoint | (combining ?? 0));
  };
  for (const given of codePoints) {
    for (let codePoint: number | undefined = given; codePoint !== undefined;) {
      if (codePoint < 0x80) {
        packed.push(codePoint);
      } else if (isHangul(codePoint)) {
        const index = codePoint - S0;
        add(L0 + ((index / N_COUNT) | 0));
        add(V0 + (((index % N_COUNT) / T_COUNT) | 0));
        if (index % T_COUNT > 0) add(T0 + (index % T_COUNT));
      } else {
        const parts = decompositions.get(codePoint);
        if (parts) pending.push(...parts);
        else add(codePoint);
      }
      codePoint = pending.pop();
    }
  }
  // Canonical ordering: marks that follow one another are sorted by class, and keep their order within one.
  // `sort` keeps that order. The reference moves them one by one, which never ends for a text of marks.
  if (reorder) {
    for (let start = 0; start < packed.length; start++) {
      if (classOf(packed[start]!) === 0) continue;
      let end = start + 1;
      while (end < packed.length && classOf(packed[end]!) > 0) end++;
      const run = packed.slice(start, end).sort((a, b) => classOf(a) - classOf(b));
      for (const mark of run) packed[start++] = mark;
    }
  }
  return packed;
};

/** The canonical composition of a decomposition. */
const compose = (packed: ReadonlyArray<number>): Array<number> => {
  const codePoints: Array<number> = [];
  /** The marks after the starter that did not compose with it. */
  const marks: Array<number> = [];
  let starter = -1;
  let previous = 0;
  // one by one: a call takes only so many arguments, and a text can hold any number of marks
  const endStarter = () => {
    codePoints.push(starter);
    for (const mark of marks) codePoints.push(mark);
    marks.length = 0;
  };
  for (const item of packed) {
    const combining = classOf(item);
    const codePoint = codePointOf(item);
    if (starter === -1) {
      if (combining === 0) starter = codePoint;
      else codePoints.push(codePoint);
    } else if (previous > 0 && previous >= combining) {
      // blocked from the starter by the mark before it
      if (combining === 0) {
        endStarter();
        starter = codePoint;
      } else {
        marks.push(codePoint);
      }
      previous = combining;
    } else {
      const both = composed(starter, codePoint);
      if (both >= 0) {
        starter = both;
      } else if (previous === 0 && combining === 0) {
        codePoints.push(starter);
        starter = codePoint;
      } else {
        marks.push(codePoint);
        previous = combining;
      }
    }
  }
  if (starter >= 0) endStarter();
  return codePoints;
};

/** Normalisation Form D: every character as its base and its marks, in canonical order. */
export const nfd = (codePoints: ReadonlyArray<number>): Array<number> =>
  decompose(codePoints).map(codePointOf);

/** Normalisation Form C: decomposed, then composed again. */
export const nfc = (codePoints: ReadonlyArray<number>): Array<number> =>
  compose(decompose(codePoints));
