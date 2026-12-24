import type { Hex } from "@ethect/core";

/** What RLP writes: bytes, a number without its zeros, or a list. */
export type Item = Hex.Hex | bigint | boolean | ReadonlyArray<Item>;

const digits = (value: bigint) => {
  const hex = value === 0n ? "" : value.toString(16);
  return hex.length % 2 ? `0${hex}` : hex;
};

const withLength = (short: number, payload: string) => {
  const length = payload.length / 2;
  if (length < 56) return digits(BigInt(short + length)) + payload;
  const written = digits(BigInt(length));
  return digits(BigInt(short + 55 + written.length / 2)) + written + payload;
};

/** The digits of an item. The library writes the transactions of Ethereum, not those of an L2. */
export const rlp = (item: Item): string => {
  if (typeof item === "object") return withLength(0xc0, item.map(rlp).join(""));
  const bytes = typeof item === "string" ? item.slice(2) : digits(BigInt(item));
  return bytes.length === 2 && Number(`0x${bytes}`) < 0x80 ? bytes : withLength(0x80, bytes);
};
