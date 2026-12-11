/**
 * Hex, Quantity, Address and keccak256: ethect next to viem and ox.
 *
 *   cd packages/bench && vpx src/speed/primitives.bench.ts
 *
 * Groups whose name says `×N` time N operations per sample.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { Address, Hash, Hex, Quantity } from "@ethect/core";
import { Effect, Exit, Result, Schema } from "effect";
import { Address as OxAddress, Bytes as OxBytes, Hash as OxHash, Hex as OxHex } from "ox";
import {
  bytesToHex,
  checksumAddress,
  concatHex,
  hexToBigInt,
  hexToBytes,
  isAddress,
  keccak256,
  numberToHex,
  stringToHex,
} from "viem";
import { compare } from "../harness.ts";
import { addresses, amount, bytes, cycle, plain, text, times, word } from "./fixtures/data.ts";

const FILE = "primitives";
const K = 1000;

// ---------------------------------------------------------------- Hex

{
  const inputs = Array.from({ length: K }, (_, index) => bytes(32, index));
  const each = (fn: (b: Uint8Array) => string) => () => {
    let last = "";
    for (const input of inputs) last = fn(input);
    return last;
  };
  await compare(
    FILE,
    "Hex.fromBytes 32 B ×1000",
    {
      ethect: each(Hex.fromBytes),
      viem: each((b) => bytesToHex(b)),
      ox: each((b) => OxHex.fromBytes(b)),
    },
    { same: plain },
  );
}

{
  const input = bytes(4096);
  await compare(
    FILE,
    "Hex.fromBytes 4 KiB",
    {
      ethect: () => Hex.fromBytes(input),
      viem: () => bytesToHex(input),
      ox: () => OxHex.fromBytes(input),
    },
    { same: plain },
  );
}

{
  const inputs = Array.from({ length: K }, (_, index) => word(index));
  const each = (fn: (h: `0x${string}`) => Uint8Array) => () => {
    let last: Uint8Array | undefined;
    for (const input of inputs) last = fn(input);
    return last;
  };
  await compare(
    FILE,
    "Hex.toBytes 32 B ×1000",
    {
      "ethect toBytesResult": each((h) => Result.getOrThrow(Hex.toBytesResult(h))),
      "ethect toBytes (runSync)": each((h) => Effect.runSync(Hex.toBytes(h))),
      viem: each((h) => hexToBytes(h)),
      ox: each((h) => OxBytes.fromHex(h)),
    },
    { same: plain },
  );
}

{
  const input = Hex.fromBytes(bytes(4096));
  await compare(
    FILE,
    "Hex.toBytes 4 KiB",
    {
      "ethect toBytesResult": () => Result.getOrThrow(Hex.toBytesResult(input)),
      viem: () => hexToBytes(input),
      ox: () => OxBytes.fromHex(input),
    },
    { same: plain },
  );
}

{
  const short = text(40);
  const long = text(4000);
  await compare(
    FILE,
    "Hex.fromUtf8 40 chars ×1000",
    {
      ethect: times(K, () => Hex.fromUtf8(short)),
      viem: times(K, () => stringToHex(short)),
      ox: times(K, () => OxHex.fromString(short)),
    },
    { same: plain },
  );
  await compare(
    FILE,
    "Hex.fromUtf8 4,000 chars",
    {
      ethect: () => Hex.fromUtf8(long),
      viem: () => stringToHex(long),
      ox: () => OxHex.fromString(long),
    },
    { same: plain },
  );
}

{
  const parts = [word(1), word(2).slice(0, 10), word(3), word(4)] as Array<`0x${string}`>;
  const [a, b, c, d] = parts as [`0x${string}`, `0x${string}`, `0x${string}`, `0x${string}`];
  await compare(
    FILE,
    "Hex.concat 4 values ×1000",
    {
      ethect: times(K, () => Hex.concat(a, b, c, d)),
      viem: times(K, () => concatHex(parts)),
      ox: times(K, () => OxHex.concat(a, b, c, d)),
    },
    { same: plain },
  );
}

// ---------------------------------------------------------------- Quantity

{
  const values = Array.from({ length: K }, (_, index) => amount(index));
  const hexes = values.map((value) => `0x${value.toString(16)}` as `0x${string}`);
  const decodeExit = Schema.decodeUnknownExit(Quantity.schema);
  const decodeEffect = Schema.decodeUnknownEffect(Quantity.schema);
  const decodeSync = Schema.decodeUnknownSync(Quantity.schema);
  // What the schema does, written by hand: the same pattern, the same refusal of a negative value.
  const WIRE = /^0x[0-9a-fA-F]*$/;
  const handWritten = (hex: string): bigint | undefined =>
    WIRE.test(hex) ? BigInt(hex === "0x" ? "0x0" : hex) : undefined;
  const each = (fn: (h: `0x${string}`) => unknown) => () => {
    let last: unknown;
    for (const hex of hexes) last = fn(hex);
    return last;
  };
  await compare(
    FILE,
    "Quantity hex -> bigint ×1000",
    {
      "ethect decodeUnknownExit": each((h) => {
        const exit = decodeExit(h);
        return Exit.isSuccess(exit) ? exit.value : undefined;
      }),
      "ethect decodeEffect+runSync": each((h) => Effect.runSync(decodeEffect(h))),
      "ethect decodeUnknownSync": each((h) => decodeSync(h)),
      "hand-written (regex+BigInt)": each(handWritten),
      viem: each((h) => hexToBigInt(h)),
      ox: each((h) => OxHex.toBigInt(h)),
    },
    { same: plain },
  );

  const encodeExit = Schema.encodeUnknownExit(Quantity.schema);
  const eachValue = (fn: (v: bigint) => unknown) => () => {
    let last: unknown;
    for (const value of values) last = fn(value);
    return last;
  };
  await compare(
    FILE,
    "Quantity bigint -> hex ×1000",
    {
      "ethect encodeUnknownExit": eachValue((v) => {
        const exit = encodeExit(v);
        return Exit.isSuccess(exit) ? exit.value : undefined;
      }),
      "hand-written (check+toString)": eachValue((v) =>
        typeof v === "bigint" && v >= 0n ? `0x${v.toString(16)}` : undefined,
      ),
      viem: eachValue((v) => numberToHex(v)),
      ox: eachValue((v) => OxHex.fromNumber(v)),
    },
    { same: plain },
  );
}

// ---------------------------------------------------------------- keccak256

{
  const short = bytes(32);
  const long = bytes(4096);
  await compare(
    FILE,
    "keccak256 32 B ×1000",
    {
      ethect: times(K, () => Hash.keccak256(short)),
      "noble 2.4 raw (no hex)": times(K, () => keccak_256(short)),
      viem: times(K, () => keccak256(short)),
      ox: times(K, () => OxHash.keccak256(short, { as: "Hex" })),
    },
    { same: plain },
  );
  await compare(
    FILE,
    "keccak256 4 KiB",
    {
      ethect: () => Hash.keccak256(long),
      viem: () => keccak256(long),
      ox: () => OxHash.keccak256(long, { as: "Hex" }),
    },
    { same: plain },
  );
}

// ---------------------------------------------------------------- Address

/** ethect's checksum, as it is in `src/primitives/Address.ts`, with the hash read as bytes and the text built from char codes. */
const proposedChecksum = (() => {
  const capacity = 8192;
  const entries = new Map<string, string>();
  const order: Array<string> = [];
  let next = 0;
  const input = new Uint8Array(40);
  const out = new Uint8Array(42);
  out[0] = 48; // 0
  out[1] = 120; // x
  const latin1 = new TextDecoder("latin1");
  return (lower: string): string => {
    const kept = entries.get(lower);
    if (kept !== undefined) return kept;
    for (let i = 0; i < 40; i++) input[i] = lower.charCodeAt(i + 2);
    const hash = keccak_256(input);
    for (let i = 0; i < 40; i++) {
      const code = input[i]!;
      const nibble = i % 2 === 0 ? hash[i >> 1]! >> 4 : hash[i >> 1]! & 0x0f;
      // a letter a-f is upper-cased when its nibble is 8 or more
      out[i + 2] = nibble >= 8 && code >= 97 ? code - 32 : code;
    }
    const checksummed = latin1.decode(out);
    if (!entries.has(lower)) {
      if (order.length < capacity) order.push(lower);
      else {
        entries.delete(order[next]!);
        order[next] = lower;
        next = (next + 1) % capacity;
      }
    }
    entries.set(lower, checksummed);
    return checksummed;
  };
})();

{
  // more distinct addresses than any of the three caches holds (8,192): every call hashes
  const lower = addresses(20_000) as ReadonlyArray<Address.Address>;
  const checksummed = lower.map((each) => checksumAddress(each));
  const cold = (fn: (a: Address.Address) => string) => {
    const next = cycle(lower);
    return () => fn(next());
  };
  await compare(
    FILE,
    "Address.checksum, cold cache (20k distinct)",
    {
      ethect: cold(Address.checksum),
      "ethect (proposed)": cold(proposedChecksum),
      viem: cold((a) => checksumAddress(a)),
      ox: cold((a) => OxAddress.checksum(a)),
    },
    // each contender is asked for the first address once
    { same: (value) => value },
  );

  const one = lower[7]!;
  await compare(
    FILE,
    "Address.checksum, warm cache (same address) ×1000",
    {
      ethect: times(K, () => Address.checksum(one)),
      "ethect (proposed)": times(K, () => proposedChecksum(one)),
      viem: times(K, () => checksumAddress(one)),
      ox: times(K, () => OxAddress.checksum(one)),
    },
    { same: (value) => value },
  );

  // validate and normalise: what `Address.make` does. viem and ox validate, then the caller lowercases.
  const lowerHot = lower[11]!;
  const mixedHot = checksummed[11]!;
  const normalise = {
    "ethect makeResult": (value: string) => Result.getOrThrow(Address.makeResult(value)),
    "ethect make (runSync)": (value: string) => Effect.runSync(Address.make(value)),
    "viem isAddress+lower": (value: string) => {
      if (!isAddress(value)) throw new Error("invalid");
      return value.toLowerCase();
    },
    "ox validate+lower": (value: string) => {
      if (!OxAddress.validate(value)) throw new Error("invalid");
      return value.toLowerCase();
    },
  };
  const hot = (value: string) =>
    Object.fromEntries(
      Object.entries(normalise).map(([name, fn]) => [name, times(K, () => fn(value))]),
    );
  await compare(FILE, "Address.make from lowercase ×1000", hot(lowerHot), { same: plain });
  await compare(FILE, "Address.make from checksummed, warm cache ×1000", hot(mixedHot), {
    same: plain,
  });
  const coldMake = (fn: (value: string) => string) => {
    const next = cycle(checksummed);
    return () => fn(next());
  };
  await compare(
    FILE,
    "Address.make from checksummed, cold cache (20k distinct)",
    Object.fromEntries(Object.entries(normalise).map(([name, fn]) => [name, coldMake(fn)])),
    { same: plain },
  );

  const coldIs = (fn: (value: string) => boolean, list: ReadonlyArray<string>) => {
    const next = cycle(list);
    return times(100, () => fn(next()));
  };
  await compare(
    FILE,
    "isAddress lowercase, 20k distinct ×100",
    {
      ethect: coldIs(Address.isAddress, lower),
      viem: coldIs((value) => isAddress(value), lower),
      ox: coldIs((value) => OxAddress.validate(value), lower),
    },
    { same: (value) => value },
  );
  await compare(
    FILE,
    "isAddress checksummed, 20k distinct (cold) ×100",
    {
      ethect: coldIs(Address.isAddress, checksummed),
      viem: coldIs((value) => isAddress(value), checksummed),
      ox: coldIs((value) => OxAddress.validate(value), checksummed),
    },
    { same: (value) => value },
  );
}
