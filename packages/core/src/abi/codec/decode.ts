/**
 * Bytes to plain ABI values, as strictly as Solidity reads them.
 *
 * - An offset or a length never leads outside the data.
 * - A word that is not a value of its type is refused: a `bool` that is
 *   neither 0 nor 1, bits above an integer or an address, bits below a `bytesN`.
 * - The data is read 32 times over at most. Values may share their bytes, as
 *   Solidity lets them. Data whose offsets make the same bytes be read a
 *   million times is refused, so decoding cannot run away.
 * - What follows the last value is ignored.
 *
 * The first thing found wrong is kept, and nothing is read after it.
 */
import { Result } from "effect";
import * as Hex from "../../primitives/Hex.ts";
import type { Component, Layout, Reading, Value } from "../Type.ts";

// A text keeps the byte order mark it starts with: it is part of what was written.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const WORD = 32;
/** How many times over the data may be read: more than any sharing an encoder does. */
const READS = 32;

interface Input extends Reading {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  /** The bytes that may still be read. */
  budget: number;
}

const refuse = (input: Input, reason: string) => {
  input.failure ??= reason;
};

/** Whether `size` bytes can be read at `position`. Says why, when they cannot. */
const has = (input: Input, position: number, size: number): boolean => {
  if (input.failure !== undefined) return false;
  const end = position + size;
  if (end > input.bytes.length) {
    refuse(input, `The data ends at byte ${input.bytes.length}: nothing to read up to byte ${end}`);
  } else if (input.budget < size) {
    refuse(input, "The same bytes are read again and again: offsets point at each other");
  } else input.budget -= size;
  return input.failure === undefined;
};

const hexOf = (input: Input, position: number, size: number): Hex.Hex =>
  Hex.fromBytes(input.bytes.subarray(position, position + size));

/** The word at `position` as an unsigned integer. */
const unsigned = (input: Input, position: number): bigint => {
  let value = 0n;
  for (let offset = 0; offset < WORD; offset += 8) {
    const part = input.view.getBigUint64(position + offset);
    value = value === 0n ? part : (value << 64n) | part;
  }
  return value;
};

/** A length or an offset: never more than the data holds. */
const readNumber = (input: Input, position: number, what: "length" | "offset"): number => {
  if (!has(input, position, WORD)) return 0;
  const value = unsigned(input, position);
  if (value <= BigInt(input.bytes.length)) return Number(value);
  refuse(input, `The ${what} at byte ${position} leads outside the data: ${value}`);
  return 0;
};

/** Refuses the word at `position` unless its bytes from `from` to `to` are all `byte`. */
const filled = (
  input: Input,
  position: number,
  layout: Layout,
  from: number,
  to: number,
  byte = 0,
) => {
  for (let index = position + from; index < position + to; index++) {
    if (input.bytes[index] === byte) continue;
    const found = hexOf(input, position, WORD);
    return refuse(input, `The word at byte ${position} is not ${layout.signature}: ${found}`);
  }
};

/** The value of a type that is one word, all of it in the data. */
const readWord = (input: Input, position: number, layout: Layout): Value => {
  switch (layout.kind) {
    case "uint":
      filled(input, position, layout, 0, WORD - layout.bits / 8);
      return unsigned(input, position);
    case "int": {
      // every byte above the integer repeats its sign
      const above = WORD - layout.bits / 8;
      const negative = input.bytes[position + above]! >= 0x80;
      filled(input, position, layout, 0, above, negative ? 0xff : 0);
      return BigInt.asIntN(layout.bits, unsigned(input, position));
    }
    case "bool": {
      const last = input.bytes[position + WORD - 1];
      filled(input, position, layout, 0, WORD - 1);
      filled(input, position, layout, WORD - 1, WORD, last === 1 ? 1 : 0);
      return last === 1;
    }
    case "address":
      filled(input, position, layout, 0, 12);
      return hexOf(input, position + 12, 20);
    case "fixedBytes":
      filled(input, position, layout, layout.size, WORD);
      return hexOf(input, position, layout.size);
    default:
      return "";
  }
};

/** Where a value of a sequence that starts at `start` is: at `head`, or where the offset there says. */
const locate = (input: Input, start: number, head: number, layout: Layout): number =>
  layout.dynamic ? start + readNumber(input, head, "offset") : head;

/**
 * The value whose head is at `head`, in a sequence that starts at `start`. A layout of
 * `Abi.oneOf` picks how: the trying of its types is in `oneOf.ts`, shipped with it.
 */
const readAt = (input: Input, start: number, head: number, layout: Layout): Value =>
  layout.pick
    ? layout.pick(input, start, head, readAt)
    : read(input, locate(input, start, head, layout), layout);

/** The components of a tuple from `start`: an array, or for a struct an object built by position. */
const readTuple = (input: Input, start: number, components: ReadonlyArray<Component>): Value => {
  const struct = components[0]?.name !== undefined;
  const values = (struct ? {} : []) as { [key: string | number]: Value };
  let head = start;
  for (let index = 0; index < components.length && input.failure === undefined; index++) {
    const { name, layout } = components[index]!;
    values[name ?? index] = readAt(input, start, head, layout);
    head += layout.headSize;
  }
  return values;
};

/** `count` items of an array from `start`. */
const readItems = (input: Input, start: number, layout: Layout, count: number): Value => {
  // before any item: a count the data cannot hold reads nothing
  const end = start + count * layout.headSize;
  if (end > input.bytes.length) {
    refuse(
      input,
      `The data ends at byte ${input.bytes.length}: no ${count} items up to byte ${end}`,
    );
    return [];
  }
  const items: Array<Value> = [];
  for (let index = 0; index < count && input.failure === undefined; index++) {
    const head = start + index * layout.headSize;
    items.push(readAt(input, start, head, layout));
  }
  return items;
};

/** The value at `position`. Once the data is refused, what this returns is not a value. */
const read = (input: Input, position: number, layout: Layout): Value => {
  switch (layout.kind) {
    case "bytes":
    case "string": {
      const length = readNumber(input, position, "length");
      if (!has(input, position + WORD, length)) return "";
      return layout.kind === "bytes"
        ? hexOf(input, position + WORD, length)
        : decoder.decode(input.bytes.subarray(position + WORD, position + WORD + length));
    }
    case "array":
      return layout.length === undefined
        ? readItems(input, position + WORD, layout.item, readNumber(input, position, "length"))
        : readItems(input, position, layout.item, layout.length);
    case "tuple":
      return readTuple(input, position, layout.components);
    default:
      return has(input, position, WORD) ? readWord(input, position, layout) : "";
  }
};

/**
 * The values bytes hold as the components of one tuple, or why they hold none. The bytes are read
 * `reads` times over at most.
 */
export const decode = (
  components: ReadonlyArray<Component>,
  bytes: Uint8Array,
  reads = READS,
): Result.Result<ReadonlyArray<Value>, string> => {
  const input: Input = {
    bytes,
    view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    budget: reads * bytes.length,
    failure: undefined,
  };
  // no component is named: the values are an array
  const values = readTuple(input, 0, components) as ReadonlyArray<Value>;
  return input.failure === undefined ? Result.succeed(values) : Result.fail(input.failure);
};
