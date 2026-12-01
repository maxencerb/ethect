/*! Ported from @adraffy/ens-normalize, MIT License, Copyright (c) 2021 Andrew Raffensperger: the notice is in normalize.ts. */
/**
 * Reads a table of `data.ts`: base64, then an arithmetic decoder, then lists
 * written as small numbers. A port of `src/decoder.js` of the reference
 * implementation of ENSIP-15, which stores its tables this way.
 */
import { Result } from "effect";
import * as Base64 from "effect/encoding/Base64";

/** A code point and the code points that stand for it. */
export type Mapping = readonly [codePoint: number, replacement: Array<number>];

/** Gives the next number of a table. */
export type Next = () => number;

const BITS = 31;
const FULL = 2 ** BITS;
const HALF = FULL >>> 1;
const QUARTER = HALF >> 1;
const MASK = FULL - 1;

/**
 * The numbers an arithmetic coder compressed. The bytes are: how many symbols
 * there are and how often each comes, a payload, then the coded bits. A small
 * number is a symbol of its own. A large one is one of the last three symbols,
 * and its one, two or three bytes are in the payload.
 */
const decompressed = (bytes: Uint8Array): Array<number> => {
  let position = 0;
  const u16 = () => (bytes[position++]! << 8) | bytes[position++]!;

  // how often each symbol comes, summed. The first is the end mark: once.
  const symbolCount = u16();
  let total = 1;
  const sums = [0, 1];
  for (let i = 1; i < symbolCount; i++) sums.push((total += u16()));

  const payloadLength = u16();
  let payload = position;
  position += payloadLength;

  let width = 0;
  let buffer = 0;
  // past the end of the bytes, the bits are zeros
  const bit = () => {
    if (width === 0) {
      buffer = (buffer << 8) | (bytes[position++] ?? 0);
      width = 8;
    }
    return (buffer >> --width) & 1;
  };

  let register = 0;
  for (let i = 0; i < BITS; i++) register = (register << 1) | bit();

  const symbols: Array<number> = [];
  let low = 0;
  let range = FULL;
  for (;;) {
    const value = Math.floor(((register - low + 1) * total - 1) / range);
    let start = 0;
    let end = symbolCount;
    while (end - start > 1) {
      const middle = (start + end) >>> 1;
      if (value < sums[middle]!) end = middle;
      else start = middle;
    }
    if (start === 0) break;
    symbols.push(start);
    let a = low + Math.floor((range * sums[start]!) / total);
    let b = low + Math.floor((range * sums[start + 1]!) / total) - 1;
    while (((a ^ b) & HALF) === 0) {
      register = ((register << 1) & MASK) | bit();
      a = (a << 1) & MASK;
      b = ((b << 1) & MASK) | 1;
    }
    while (a & ~b & QUARTER) {
      register = (register & HALF) | ((register << 1) & (MASK >>> 1)) | bit();
      a = (a << 1) ^ HALF;
      b = ((b ^ HALF) << 1) | HALF | 1;
    }
    low = a;
    range = 1 + b - a;
  }

  const offset = symbolCount - 4;
  const byte = () => bytes[payload++]!;
  return symbols.map((symbol) => {
    switch (symbol - offset) {
      case 3:
        return offset + 0x10100 + ((byte() << 16) | (byte() << 8) | byte());
      case 2:
        return offset + 0x100 + ((byte() << 8) | byte());
      case 1:
        return offset + byte();
      default:
        return symbol - 1;
    }
  });
};

/** Reads a table of `data.ts`, number by number. */
export const reader = (table: string): Next => {
  const bytes = Result.getOrElse(Base64.decodeLenient(table), () => new Uint8Array());
  const numbers = decompressed(bytes);
  let position = 0;
  return () => numbers[position++]!;
};

/** 0, 1, 2, 3… as 0, -1, 1, -2… */
const signed = (value: number): number => (value & 1 ? ~value >> 1 : value >> 1);

/** Reads until `read` gives nothing: a zero, or no value. */
export const readWhile = <A>(read: (index: number) => A | undefined | 0): Array<A> => {
  const values: Array<A> = [];
  for (;;) {
    const value = read(values.length);
    if (!value) return values;
    values.push(value);
  }
};

/** A sorted set, written as runs of consecutive numbers: a gap from the last run, then a length. */
export const readSorted = (next: Next): Array<number> => {
  const values: Array<number> = [];
  let previous = 0;
  for (;;) {
    const gap = next();
    const length = next();
    if (!length) return values;
    previous += gap;
    for (let i = 0; i < length; i++) values.push(previous + i);
    previous += length + 1;
  }
};

/** Sorted sets, until an empty one. */
export const readSortedArrays = (next: Next): Array<Array<number>> =>
  readWhile(() => {
    const values = readSorted(next);
    return values.length > 0 ? values : undefined;
  });

/** `count` rows of `width` numbers, written column by column, each as its difference from the one above. */
const readColumns = (count: number, width: number, next: Next): Array<Array<number>> => {
  const rows: Array<Array<number>> = Array.from({ length: count }, () => []);
  for (let column = 0; column < width; column++) {
    let value = 0;
    for (const row of rows) row.push((value += signed(next())));
  }
  return rows;
};

/** Runs of mappings that go up together: `x → ys`, `x + dx → ys + dy`, and so on. */
const readRuns = (width: number, next: Next): Array<Mapping> => {
  const dx = 1 + next();
  const dy = next();
  const lengths = readWhile(next);
  return readColumns(lengths.length, 1 + width, next).flatMap(([x, ...ys], index) =>
    Array.from({ length: lengths[index]! }, (_, step): Mapping => [
      x! + step * dx,
      ys.map((y) => y + step * dy),
    ]),
  );
};

/** Mappings written one by one. */
const readRows = (width: number, next: Next): Array<Mapping> =>
  readColumns(1 + next(), 1 + width, next).map(([x, ...ys]): Mapping => [x!, ys]);

/** Mappings, by the length of what they map to: the runs first, then the rest. */
export const readMapped = (next: Next): Array<Mapping> => {
  const mappings: Array<Mapping> = [];
  for (let width = next(); width !== 0; width = next()) mappings.push(...readRuns(width, next));
  for (let width = next() - 1; width >= 0; width = next() - 1) {
    mappings.push(...readRows(width, next));
  }
  return mappings;
};

/** A node of a tree of sequences: the code points that lead to it, what it says, and what follows. */
interface Branch {
  /** Bit 0: a sequence ends here. Bit 1: remember the last code point. Bit 2: it must not be the one remembered. */
  readonly state: number;
  readonly leading: ReadonlyArray<number>;
  readonly branches: ReadonlyArray<Branch>;
}

/** The sequences of a tree, in no order. */
export const readSequences = (next: Next): Array<Array<number>> => {
  const alphabet = readSorted(next);
  const read = (leading: ReadonlyArray<number>): Branch => ({
    state: next(),
    leading,
    branches: readWhile(() => {
      const codePoints = readSorted(next).map((index) => alphabet[index]!);
      return codePoints.length > 0 ? read(codePoints) : undefined;
    }),
  });
  const sequences: Array<Array<number>> = [];
  const expand = ({ state, branches }: Branch, sequence: Array<number>, saved?: number): void => {
    const last = sequence.at(-1);
    if (state & 4 && saved === last) return;
    const remembered = state & 2 ? last : saved;
    if (state & 1) sequences.push(sequence);
    for (const branch of branches) {
      for (const codePoint of branch.leading) expand(branch, [...sequence, codePoint], remembered);
    }
  };
  expand(read([]), []);
  return sequences;
};
