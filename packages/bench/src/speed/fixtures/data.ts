/**
 * Deterministic inputs for the speed suite: every value is derived from an
 * index through keccak256, so two runs measure the same bytes.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { createRequire } from "node:module";

type Hex = `0x${string}`;

/** 32 bytes derived from `index` and a `salt`, the same on every run. */
export const seed = (index: number, salt = 0): Uint8Array =>
  keccak_256(
    Uint8Array.of(salt, index >>> 24, (index >>> 16) & 0xff, (index >>> 8) & 0xff, index & 0xff),
  );

/** The same 32 bytes as lowercase hex. */
export const word = (index: number, salt = 0): Hex => `0x${bytesToHex(seed(index, salt))}`;

/** A lowercase address derived from `index`. */
export const address = (index: number, salt = 1): Hex =>
  `0x${bytesToHex(seed(index, salt)).slice(24)}`;

/** A uint256-sized amount derived from `index`, below 2^128 so every library's fast path applies. */
export const amount = (index: number, salt = 2): bigint =>
  BigInt(`0x${bytesToHex(seed(index, salt)).slice(32)}`);

/** `count` lowercase addresses, all distinct. */
export const addresses = (count: number, salt = 1): ReadonlyArray<Hex> =>
  Array.from({ length: count }, (_, index) => address(index, salt));

/** `length` deterministic bytes. */
export const bytes = (length: number, salt = 3): Uint8Array => {
  const out = new Uint8Array(length);
  for (let offset = 0, index = 0; offset < length; offset += 32, index++) {
    out.set(seed(index, salt).subarray(0, Math.min(32, length - offset)), offset);
  }
  return out;
};

/**
 * A cursor over a list: each call gives the next item, from the start again
 * after the last. A contender that takes its input from one never sees the same
 * value twice in a row, which keeps caches honest.
 */
export const cycle = <A>(items: ReadonlyArray<A>): (() => A) => {
  let index = 0;
  return () => {
    const item = items[index]!;
    index = index + 1 === items.length ? 0 : index + 1;
    return item;
  };
};

/** The ABIs abitype ships, found from where viem is: a large JSON ABI (Seaport) and lists of signatures. */
const fromViem = createRequire(createRequire(import.meta.url).resolve("viem"));
export const abis = fromViem("abitype/abis") as {
  readonly seaportAbi: ReadonlyArray<unknown>;
  readonly seaportHumanReadableAbi: ReadonlyArray<string>;
  readonly erc20HumanReadableAbi: ReadonlyArray<string>;
  readonly erc20Abi: ReadonlyArray<unknown>;
  readonly nounsAuctionHouseAbi: ReadonlyArray<unknown>;
};

/** A string with a few non-ASCII characters, of about `length` UTF-16 units. */
export const text = (length: number): string => {
  const base = "Hello, Ethereum! Grüße, ¡hola!, こんにちは. ";
  return base.repeat(Math.ceil(length / base.length)).slice(0, length);
};

/**
 * Turns a value into one that compares across libraries: hex in lowercase,
 * objects as their own enumerable fields minus those in `drop`, sorted by name.
 */
export const plain = (value: unknown, drop: ReadonlyArray<string> = []): unknown => {
  if (typeof value === "string") return value.startsWith("0x") ? value.toLowerCase() : value;
  if (typeof value === "number") return BigInt(value);
  if (Array.isArray(value)) return value.map((item) => plain(item, drop));
  if (value instanceof Uint8Array) return `0x${bytesToHex(value)}`;
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.keys(value)
        .filter((key) => !drop.includes(key))
        .sort()
        .map((key) => [key, plain((value as Record<string, unknown>)[key], drop)]),
    );
  }
  return value;
};

/**
 * Runs `fn` `count` times and gives its last result: for work that takes less
 * than a microsecond, so that tinybench's own cost per call (about 20 ns) and
 * the millions of samples it would sort do not swamp it. Groups that use it
 * say `×count` in their name, and their times are per `count` operations.
 */
export const times =
  <A>(count: number, fn: () => A): (() => A) =>
  () => {
    let last!: A;
    for (let index = 0; index < count; index++) last = fn();
    return last;
  };
