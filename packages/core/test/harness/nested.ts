import * as Bytes from "../../src/crypto/bytes.ts";

// Lists written by hand: `Rlp.encode` calls itself for a list in a list, and throws for these.

/** What comes before the items of a list, which take `size` bytes. */
const header = (size: number): ReadonlyArray<number> => {
  if (size <= 55) return [0xc0 + size];
  const length: Array<number> = [];
  for (let rest = size; rest > 0; rest = Math.floor(rest / 0x100)) length.unshift(rest % 0x100);
  return [0xf7 + length.length, ...length];
};

/** The list of these items, each one encoded. */
export const listOf = (...items: ReadonlyArray<Uint8Array>): Uint8Array => {
  const content = Bytes.concat(items);
  return Bytes.concat([Uint8Array.from(header(content.length)), content]);
};

/** So many lists inside of each other. The innermost one holds `held` items of one byte. */
export const nested = (levels: number, held = 0): Uint8Array => {
  // from the end, since a list says the size of what is inside of it. A header is 5 bytes at most
  const bytes = new Uint8Array(held + 5 * levels);
  let at = bytes.length - held;
  for (let level = 0; level < levels; level++) {
    const written = header(bytes.length - at);
    at -= written.length;
    bytes.set(written, at);
  }
  return bytes.subarray(at);
};
