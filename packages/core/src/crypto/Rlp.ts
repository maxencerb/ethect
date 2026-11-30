/**
 * Recursive Length Prefix: how Ethereum writes bytes and lists of them, and
 * what a transaction is before it is hashed, signed or sent.
 */
import * as Bytes from "./bytes.ts";

/** What RLP encodes: bytes, or a list of what it encodes. */
export type Item = Uint8Array | ReadonlyArray<Item>;

/**
 * What goes before a payload: its length added to `offset` when it is at most
 * 55 bytes, and otherwise the size of its length, then its length.
 */
const prefix = (offset: 0x80 | 0xc0, length: number): Uint8Array => {
  if (length <= 55) return Uint8Array.of(offset + length);
  const size = Bytes.fromUint(BigInt(length));
  return Uint8Array.of(offset + 55 + size.length, ...size);
};

/** Encodes bytes, or a list nested to any depth. */
export const encode = (item: Item): Uint8Array => {
  if (!(item instanceof Uint8Array)) {
    const payload = Bytes.concat(item.map(encode));
    return Bytes.concat([prefix(0xc0, payload.length), payload]);
  }
  // a single byte below 0x80 is its own encoding
  if (item.length === 1 && item[0]! < 0x80) return item;
  return Bytes.concat([prefix(0x80, item.length), item]);
};
