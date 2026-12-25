/**
 * Plain ABI values to bytes: the heads, then the tails, a dynamic value by
 * its offset.
 *
 * The values are those a type's schema encodes to, so they are what the
 * layout says: nothing is checked here. The size is counted first, and the
 * bytes are written once.
 */
import type { Component, Layout, Value } from "../Type.ts";

const encoder = new TextEncoder();
const WORD = 32;

/** The bytes a length takes once padded to whole words. */
const padded = (length: number) => Math.ceil(length / WORD) * WORD;

/** How many bytes a string is in UTF-8, without encoding it. */
const utf8Length = (text: string): number => {
  let length = text.length;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) continue;
    if (unit < 0x800) length += 1;
    else if (unit < 0xd800 || unit > 0xdbff) length += 2;
    else {
      // The first half of a pair: four bytes for the two, or three alone, as U+FFFD is.
      const next = text.charCodeAt(index + 1);
      length += 2;
      if (next >= 0xdc00 && next <= 0xdfff) index++;
    }
  }
  return length;
};

/** What a value holds for a component: by position, or by name when it is a struct's field. */
const componentOf = (value: Value, component: Component, index: number): Value =>
  component.name === undefined
    ? (value as ReadonlyArray<Value>)[index]!
    : (value as { readonly [name: string]: Value })[component.name]!;

/** The bytes components take: their heads, and the tails of the dynamic ones. */
const sizeOf = (components: ReadonlyArray<Component>, value: Value): number => {
  let size = 0;
  for (let index = 0; index < components.length; index++) {
    const component = components[index]!;
    size += component.layout.headSize;
    size += tailSize(component.layout, componentOf(value, component, index));
  }
  return size;
};

/** The bytes a value takes after the heads: none when its type is static. */
const tailSize = (layout: Layout, value: Value): number => {
  if (!layout.dynamic) return 0;
  switch (layout.kind) {
    case "bytes":
      return WORD + padded(((value as string).length - 2) / 2);
    case "string":
      return WORD + padded(utf8Length(value as string));
    case "array": {
      let size = layout.length === undefined ? WORD : 0;
      for (const item of value as ReadonlyArray<Value>) {
        size += layout.item.headSize + tailSize(layout.item, item);
      }
      return size;
    }
    case "tuple":
      return sizeOf(layout.components, value);
    default:
      return 0;
  }
};

interface Output {
  readonly bytes: Uint8Array;
  readonly view: DataView;
}

/** A length or an offset: a number, at the right of its word. */
const writeNumber = (out: Output, position: number, value: number) => {
  out.view.setUint32(position + 24, value / 0x1_0000_0000);
  out.view.setUint32(position + 28, value);
};

/** An integer in two's complement over the whole word, eight bytes at a time from the right. */
const writeInteger = (out: Output, position: number, value: bigint) => {
  let rest = value;
  for (let offset = 24; offset >= 0; offset -= 8) {
    out.view.setBigUint64(position + offset, BigInt.asUintN(64, rest));
    rest >>= 64n;
    // what is left of it is zeros already
    if (rest === 0n) return;
  }
};

const digit = (code: number) => (code <= 57 ? code - 48 : (code | 32) - 87);

/** Engines from 2025 on read hex themselves: from 20 bytes, the call costs less than the loop. */
type Native = Uint8Array & { readonly setFromHex?: (digits: string) => unknown };

/** Writes the bytes of `hex`, which is whole bytes. Returns how many they are. */
const writeHex = (out: Output, position: number, hex: string): number => {
  const length = (hex.length - 2) / 2;
  const bytes: Native = out.bytes;
  if (length >= 20 && bytes.setFromHex !== undefined) {
    (bytes.subarray(position, position + length) as Native).setFromHex!(hex.slice(2));
    return length;
  }
  for (let index = 0; index < length; index++) {
    const high = digit(hex.charCodeAt(2 + index * 2));
    bytes[position + index] = (high << 4) | digit(hex.charCodeAt(3 + index * 2));
  }
  return length;
};

/**
 * Writes one value of a sequence that starts at `start`: in its place at
 * `head` when its type is static, and otherwise at `tail`, with its offset
 * at `head`. Returns where the tails end.
 */
const place = (
  out: Output,
  start: number,
  head: number,
  tail: number,
  layout: Layout,
  value: Value,
): number => {
  if (!layout.dynamic) {
    write(out, head, layout, value);
    return tail;
  }
  writeNumber(out, head, tail - start);
  return write(out, tail, layout, value);
};

/** Writes the components of a tuple from `start`. Returns where they end. */
const writeTuple = (
  out: Output,
  start: number,
  components: ReadonlyArray<Component>,
  value: Value,
): number => {
  let head = start;
  let tail = start;
  for (const component of components) tail += component.layout.headSize;
  for (let index = 0; index < components.length; index++) {
    const component = components[index]!;
    const part = componentOf(value, component, index);
    tail = place(out, start, head, tail, component.layout, part);
    head += component.layout.headSize;
  }
  return tail;
};

/** Writes the items of an array from `start`. Returns where they end. */
const writeItems = (
  out: Output,
  start: number,
  layout: Layout,
  items: ReadonlyArray<Value>,
): number => {
  let head = start;
  let tail = start + items.length * layout.headSize;
  for (const item of items) {
    tail = place(out, start, head, tail, layout, item);
    head += layout.headSize;
  }
  return tail;
};

/** Writes a value at `position`. Returns where it ends. */
const write = (out: Output, position: number, layout: Layout, value: Value): number => {
  switch (layout.kind) {
    case "uint":
    case "int":
      writeInteger(out, position, value as bigint);
      return position + WORD;
    case "bool":
      out.bytes[position + WORD - 1] = value === true ? 1 : 0;
      return position + WORD;
    case "address":
      writeHex(out, position + 12, value as string);
      return position + WORD;
    case "fixedBytes":
      writeHex(out, position, value as string);
      return position + WORD;
    case "bytes": {
      const length = writeHex(out, position + WORD, value as string);
      writeNumber(out, position, length);
      return position + WORD + padded(length);
    }
    case "string": {
      const text = encoder.encodeInto(value as string, out.bytes.subarray(position + WORD));
      writeNumber(out, position, text.written);
      return position + WORD + padded(text.written);
    }
    case "array": {
      const items = value as ReadonlyArray<Value>;
      if (layout.length !== undefined) return writeItems(out, position, layout.item, items);
      writeNumber(out, position, items.length);
      return writeItems(out, position + WORD, layout.item, items);
    }
    case "tuple":
      return writeTuple(out, position, layout.components, value);
    default:
      return position;
  }
};

/** The encoding of values as the components of one tuple: the arguments of a call. */
export const encode = (
  components: ReadonlyArray<Component>,
  values: ReadonlyArray<Value>,
): Uint8Array => {
  const bytes = new Uint8Array(sizeOf(components, values));
  writeTuple({ bytes, view: new DataView(bytes.buffer) }, 0, components, values);
  return bytes;
};
