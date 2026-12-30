/**
 * Recursive Length Prefix: how Ethereum writes bytes and lists of them, and
 * what a transaction is before it is hashed, signed or sent.
 */
import { Result } from "effect";
import { empty } from "./bytes.ts";
import { RlpError } from "./errors.ts";

export { RlpError as Error } from "./errors.ts";

/** What RLP encodes: bytes, or a list of what it encodes. */
export type Item = Uint8Array | ReadonlyArray<Item>;

/** How many bytes a length takes, big-endian with no leading zero. */
const sizeOf = (length: number): number => {
  let size = 1;
  for (let rest = length; rest >= 0x100; rest = Math.floor(rest / 0x100)) size++;
  return size;
};

/**
 * How many bytes go before a payload: one up to 55 bytes, and otherwise one more per byte of its
 * length.
 */
const headerOf = (length: number): number => (length <= 55 ? 1 : 1 + sizeOf(length));

/** A single byte below 0x80 is its own encoding. */
const isOwn = (bytes: Uint8Array): boolean => bytes.length === 1 && bytes[0]! < 0x80;

/**
 * The size of `item` encoded. The payload of each list is pushed to
 * `payloads` in the order the lists are met, which is the order they are
 * written in.
 */
const measure = (item: Item, payloads: Array<number>): number => {
  if (item instanceof Uint8Array) return isOwn(item) ? 1 : headerOf(item.length) + item.length;
  const slot = payloads.push(0) - 1;
  let payload = 0;
  for (const child of item) payload += measure(child, payloads);
  payloads[slot] = payload;
  return headerOf(payload) + payload;
};

/**
 * Encodes bytes, or a list, after the bytes of `before`: the type a typed
 * transaction starts with.
 *
 * It calls itself for a list in a list: one nested thousands deep is more than
 * the stack holds, and throws. What {@link decode} gives is never that deep.
 */
export const encode = (item: Item, before: Uint8Array = empty): Uint8Array => {
  // two passes, so that each byte is written once and into one buffer: the sizes, then the bytes
  const payloads: Array<number> = [];
  const out = new Uint8Array(before.length + measure(item, payloads));
  out.set(before);
  let at = before.length;
  let list = 0;

  /**
   * What goes before a payload: its length added to `offset` when it is at
   * most 55 bytes, and otherwise the size of its length, then its length.
   */
  const header = (offset: 0x80 | 0xc0, length: number) => {
    if (length <= 55) {
      out[at++] = offset + length;
      return;
    }
    const size = sizeOf(length);
    out[at] = offset + 55 + size;
    for (let index = size, rest = length; index >= 1; index--, rest = Math.floor(rest / 0x100)) {
      out[at + index] = rest % 0x100;
    }
    at += 1 + size;
  };

  const write = (item: Item): void => {
    if (!(item instanceof Uint8Array)) {
      header(0xc0, payloads[list++]!);
      for (const child of item) write(child);
    } else if (isOwn(item)) {
      out[at++] = item[0]!;
    } else {
      header(0x80, item.length);
      out.set(item, at);
      at += item.length;
    }
  };

  write(item);
  return out;
};

/** Where the content of an item is, `[start, end)`, and whether it is a list. */
interface Content {
  readonly start: number;
  readonly end: number;
  readonly list: boolean;
}

/** The failure of RLP: which of the reasons, and the words. */
export const failed = (_tag: RlpError["reason"]["_tag"], message: string) =>
  Result.fail(new RlpError({ reason: { _tag }, message }));

const malformed = (at: number, why: string) =>
  failed("InvalidBytes", `The item at byte ${at} ${why}`);

/**
 * The content of the item at `at`, which has to end by `limit`: where the list that holds it does.
 */
const contentAt = (
  bytes: Uint8Array,
  at: number,
  limit: number,
): Result.Result<Content, RlpError> => {
  const first = bytes[at]!;
  if (first < 0x80) return Result.succeed({ start: at, end: at + 1, list: false });
  const list = first >= 0xc0;
  const said = first - (list ? 0xc0 : 0x80);
  // up to 55, it is the length. Above, how many bytes the length takes is what it exceeds 55 by
  const size = Math.max(said - 55, 0);
  const start = at + 1 + size;
  let length = size === 0 ? said : 0;
  for (let index = at + 1; index < start; index++) length = length * 0x100 + (bytes[index] ?? 0);
  if (start + length > limit) return malformed(at, "says it is longer than the bytes that follow");
  // each value has one encoding, so that the same bytes always have the same hash
  if (size > 0 && (length <= 55 || bytes[at + 1] === 0)) {
    return malformed(at, "writes its length in more bytes than it takes");
  }
  if (!list && length === 1 && bytes[start]! < 0x80) {
    return malformed(at, "is a single byte below 0x80 written with a length");
  }
  return Result.succeed({ start, end: start + length, list });
};

/**
 * How many lists may be inside of each other. What is read here is encoded, walked and compared by
 * functions that call themselves for a list in a list, and somebody else may have written it: a
 * level costs them a few bytes, so without a limit they could exhaust the stack. Nothing Ethereum
 * writes nests more than a few levels.
 */
export const DEEPEST = 64;

/**
 * Decodes the one item `bytes` are the encoding of: what {@link encode} gives back the same
 * bytes for, and nothing else. An item is a view of `bytes`, not a copy. Lists nested deeper
 * than 64 are refused.
 */
export const decode = (bytes: Uint8Array): Result.Result<Item, RlpError> => {
  const whole: Array<Item> = [];
  const open: Array<{ readonly items: Array<Item>; readonly end: number }> = [];
  let inner = { items: whole, end: bytes.length };
  for (let at = 0; at < bytes.length;) {
    if (inner.items === whole && whole.length === 1) {
      return failed("InvalidBytes", `The item ends at byte ${at}, and more follows`);
    }
    const content = contentAt(bytes, at, inner.end);
    if (Result.isFailure(content)) return Result.fail(content.failure);
    const { start, end, list } = content.success;
    if (list) {
      if (open.length === DEEPEST) {
        return failed(
          "TooDeep",
          `The item at byte ${at} is a list ${DEEPEST + 1} deep, and ${DEEPEST} is the most`,
        );
      }
      const items: Array<Item> = [];
      inner.items.push(items);
      open.push(inner);
      inner = { items, end };
      at = start;
    } else {
      inner.items.push(bytes.subarray(start, end));
      at = end;
    }
    // what ends here ends every list it was the last item of
    while (at === inner.end && open.length > 0) inner = open.pop()!;
  }
  const [item] = whole;
  return item === undefined
    ? failed("InvalidBytes", "There are no bytes to decode")
    : Result.succeed(item);
};
