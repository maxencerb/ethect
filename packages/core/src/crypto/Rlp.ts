/**
 * Recursive Length Prefix: how Ethereum writes bytes and lists of them, and
 * what a transaction is before it is hashed, signed or sent.
 */

/** What RLP encodes: bytes, or a list of what it encodes. */
export type Item = Uint8Array | ReadonlyArray<Item>;

const empty = Uint8Array.of();

/** How many bytes a length takes, big-endian with no leading zero. */
const sizeOf = (length: number): number => {
  let size = 1;
  for (let rest = length; rest >= 0x100; rest = Math.floor(rest / 0x100)) size++;
  return size;
};

/** How many bytes go before a payload: one up to 55 bytes, and otherwise one more per byte of its length. */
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
 * Encodes bytes, or a list nested to any depth, after the bytes of `before`:
 * the type a typed transaction starts with.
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
