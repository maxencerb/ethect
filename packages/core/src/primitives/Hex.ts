/**
 * `0x`-prefixed hexadecimal strings, the wire format of every Ethereum JSON-RPC
 * byte value.
 */
import { Context, Data, Effect, Result, Schema, SchemaTransformation } from "effect";
import * as Encoding from "effect/encoding/Hex";
import * as Plain from "../internal/plain.ts";
import { quoted, textOf, typed } from "../internal/quoted.ts";

/**
 * A `0x`-prefixed hexadecimal string, of bytes or of a number. What this library
 * decodes or builds is lowercase, so two values read from a node compare with
 * `===`; a value written by hand keeps the case it was written in.
 */
export type Hex = `0x${string}`;

/** A string that is not valid hex, not hex of the expected length, or not that of a text. */
class HexError extends Data.TaggedError("HexError")<{
  /**
   * What is wrong with it:
   *
   * - `Characters`: it does not start with `0x`, or a character after that is no hex digit
   * - `Length`: it is hex, of another number of bytes than what it is for: a hash has 32
   * - `NotText`: of {@link toUtf8} alone. The bytes are no UTF-8
   * - `OutOfRange`: of {@link fromBigInt}, for a number that does not fit: `value` is its digits. And
   *   of `Address.fromPublicKey`, for a key that is no point of secp256k1
   */
  readonly reason:
    | { readonly _tag: "Characters" }
    | { readonly _tag: "Length" }
    | { readonly _tag: "NotText" }
    | { readonly _tag: "OutOfRange" };
  /**
   * The text, as it was given, for a form that shows it. It may hold what was typed by mistake,
   * such as a private key, so do not log it.
   */
  readonly value: string;
  /** What is wrong with it. A text of more than 42 characters is not quoted: its length is said. */
  readonly message: string;
}> {}

export { HexError as Error };

// What each character is worth as a hex digit, 16 for what is none. Built by a call, which the
// build marks pure: a program that reads no hex drops it. `Quantity`, `crypto/bytes.ts` and
// `abi/codec/hex.ts` have a table of their own: one that is imported costs a third more here.
const DIGITS = (() => {
  const digits = new Uint8Array(128).fill(16);
  for (let digit = 0; digit < 16; digit++) {
    digits["0123456789abcdef".charCodeAt(digit)] = digit;
    digits["0123456789ABCDEF".charCodeAt(digit)] = digit;
  }
  return digits;
})();
const digitAt = (value: string, index: number): number => {
  const code = value.charCodeAt(index);
  return code < 128 ? DIGITS[code]! : 16;
};

/**
 * Whether `value` is `0x` and hex digits. Read from the table, where a
 * character past it reads `undefined`, which is not below 16 either: inside a
 * decoder, this costs less than a regular expression on a 32-byte hash.
 */
const isHexText = (value: string): boolean => {
  if (value.charCodeAt(0) !== 48 || value.charCodeAt(1) !== 120) return false;
  for (let index = 2; index < value.length; index++) {
    if (!(DIGITS[value.charCodeAt(index)]! < 16)) return false;
  }
  return true;
};

/** Whether `u` is a `0x`-prefixed hexadecimal string. */
export const isHex = (u: unknown): u is Hex => typeof u === "string" && isHexText(u);

/** Pure variant of {@link make}, for callers that compose `Result`s. */
export const makeResult = (value: string): Result.Result<Hex, HexError> =>
  isHex(value) ? Result.succeed(value.toLowerCase() as Hex) : invalidHex(value);

/**
 * Validates hex that comes from outside, such as calldata a person pasted, and gives it in
 * lowercase. An odd number of digits passes, as in {@link schema}: a number is hex too.
 */
export const make = (value: string): Effect.Effect<Hex, HexError> =>
  Effect.fromResult(makeResult(value));

/**
 * The hex of a constant written in the source, such as a bytecode: validated as {@link make}
 * validates it, and in lowercase. What is no hex **throws** the `Hex.Error`, when the module loads.
 */
export const makeUnsafe = (value: string): Hex => Result.getOrThrow(makeResult(value));

// Whether `value` starts with `0x`: all that is read of the hex of an answer that is trusted.
const prefixed = (value: string): boolean =>
  value.charCodeAt(0) === 48 && value.charCodeAt(1) === 120;

/**
 * How the hex of what a node answers is checked: its hashes, its addresses and
 * its bytes.
 *
 * ```text
 * "shape"    it is a string that starts with `0x`, as long as what it is: 66 characters
 *            for a hash, 42 for an address, any length for bytes. Its digits are not read
 * "strict"   the same, and every character after `0x` is a hex digit
 * ```
 *
 * Either way it decodes to lowercase. A quantity is always read in full: its
 * digits are what it is worth. So is everything a program passes in: an
 * address, the params of a call.
 */
export type Check = "shape" | "strict";

/**
 * How the hex of an answer is checked inside a program: a reference, `"shape"`
 * where nothing says otherwise. Reading every digit of an answer is most of
 * what decoding it costs, and a node a program chose is trusted to send hex
 * where hex goes. One that is not is checked with `"strict"`: for one call
 * with {@link withCheck}, for a whole program with
 * `Layer.succeed(Hex.Check, "strict")`. A read of a function with a read rule that joins the
 * same read on its way, or is answered from memory, gets the answer as the read that asked the
 * node had it checked: for a strict check of every answer, give it to the whole program.
 */
export const Check: Context.Reference<Check> = Context.Reference<Check>("@ethect/core/Hex/Check", {
  defaultValue: () => "shape",
});

/** Every answer decoded inside `effect` has its hex checked as `check` says. */
export const withCheck =
  (check: Check) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(effect, Check, check);

/**
 * Schema for a hex string matching `pattern`, described as `expected` in
 * decoding errors. The pattern is written for lowercase digits and must only
 * match `0x`-prefixed strings. Decoding lowercases, then matches; encoding
 * takes either case and sends the value as it is.
 */
export const matching = (pattern: RegExp, expected: string) =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.String.check(
        Schema.isPattern(new RegExp(pattern.source, "i"), {
          expected,
          // what the schema generates is lowercase, as what it decodes is
          arbitraryConstraint: { patterns: [{ source: pattern.source, flags: "" }] },
        }),
      ).pipe(
        // the pattern has already established what the type says
        Schema.refine((value): value is Hex => value.startsWith("0x")),
      ),
      SchemaTransformation.toLowerCase(),
    ),
  );

/** The type of a hex schema, under a name: the types built on it stay short. */
export interface schema extends Schema.decodeTo<Schema.refine<Hex, Schema.String>, Schema.String> {}

/**
 * What {@link matching} builds, as one check in place of the pattern and the
 * refinement after it: a node's answers hold thousands of hashes, and each
 * check is a step of the decoder for every one of them. `digits` is the
 * pattern of what the schema generates.
 */
const lowercased = (
  is: (value: string) => boolean,
  shape: (value: string) => boolean,
  digits: string,
  expected: string,
): schema =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.String.pipe(
        Schema.refine(
          (value): value is Hex => is(value),
          Plain.trusting(
            shape,
            Plain.tested(is, {
              expected,
              arbitraryConstraint: { patterns: [{ source: `^0x${digits}$`, flags: "" }] },
            }),
          ),
        ),
      ),
      SchemaTransformation.toLowerCase(),
    ),
  );

/**
 * Schema for any `0x`-prefixed hexadecimal string. An odd number of digits is
 * allowed: quantities are hex too.
 */
export const schema: schema = lowercased(
  isHexText,
  prefixed,
  "[0-9a-f]*",
  "a 0x-prefixed hex string",
);

/** Schema for exactly `size` bytes of hex, such as a 32-byte hash or an 8-byte nonce. */
export const sized = (size: number): schema =>
  lowercased(
    (value) => value.length === 2 + size * 2 && isHexText(value),
    (value) => value.length === 2 + size * 2 && prefixed(value),
    `[0-9a-f]{${size * 2}}`,
    `${size} bytes of 0x-prefixed hex`,
  );

/** Encodes bytes as a lowercase hex string. */
export const fromBytes = (bytes: Uint8Array): Hex => `0x${Encoding.encode(bytes)}`;

/** Encodes a string as UTF-8 and returns it as hex. */
export const fromUtf8 = (value: string): Hex => `0x${Encoding.encode(value)}`;

// An odd number of digits is read as a number is: with a zero in front.
const wholeBytes = (digits: string) => (digits.length % 2 === 0 ? digits : `0${digits}`);

const invalidHex = (hex: string) =>
  Result.fail(
    new HexError({
      reason: { _tag: "Characters" },
      value: hex,
      message: `Expected a 0x-prefixed hex string, got ${typed(hex)}`,
    }),
  );

/** Pure parser behind {@link toBytes}, for callers that compose `Result`s. */
export const toBytesResult = (hex: string): Result.Result<Uint8Array, HexError> => {
  // a number out of a JSON body is no text, whatever its type says
  if (typeof hex !== "string" || !hex.startsWith("0x")) return invalidHex(hex);
  const digits = hex.length - 2;
  // Past 64 bytes, Effect's decoder hands the digits to the native `Uint8Array.fromHex` where
  // there is one. Up to that, they are read here, in place: no copy of them, no closure.
  if (digits > 128) {
    // That of Node 26 reads a letter past U+00FF as its low byte, so that a Cyrillic letter is a
    // digit: a text that takes more bytes than characters in UTF-8 has one, and is refused.
    if (new TextEncoder().encode(hex).length !== hex.length) return invalidHex(hex);
    const bytes = Encoding.decode(wholeBytes(hex.slice(2)));
    return Result.isSuccess(bytes) ? Result.succeed(bytes.success) : invalidHex(hex);
  }
  const bytes = new Uint8Array((digits + 1) >> 1);
  // an odd first digit is a byte alone, as if a zero stood in front of it
  let index = 2;
  let at = 0;
  if (digits % 2 === 1) {
    const low = digitAt(hex, index++);
    if (low === 16) return invalidHex(hex);
    bytes[at++] = low;
  }
  for (; index < hex.length; index += 2) {
    const high = digitAt(hex, index);
    const low = digitAt(hex, index + 1);
    if ((high | low) > 15) return invalidHex(hex);
    bytes[at++] = (high << 4) | low;
  }
  return Result.succeed(bytes);
};

/**
 * Decodes a hex string into bytes. An odd number of digits is read with a zero
 * in front, as {@link size} counts it: `0x123` is the two bytes `01 23`.
 */
export const toBytes = (hex: string): Effect.Effect<Uint8Array, HexError> =>
  Effect.fromResult(toBytesResult(hex));

/** Number of bytes {@link toBytes} reads from a hex string. */
export const size = (hex: Hex): number => Math.ceil((hex.length - 2) / 2);

/** The most bytes a number of a contract takes: those of a `uint256`. */
const WORD = 32;

/** {@link fromBigInt} as a `Result`, for callers that compose `Result`s. */
export const fromBigIntResult = (
  value: bigint,
  options?:
    | { readonly size?: number; readonly signed?: false }
    | { readonly size: number; readonly signed: true },
): Result.Result<Hex, HexError> => {
  const { size, signed = false } = options ?? {};
  const refused = (message: string) =>
    Result.fail(new HexError({ reason: { _tag: "OutOfRange" }, value: textOf(value), message }));
  if (typeof value !== "bigint") return refused(`Expected a bigint, got ${typed(value)}`);
  if (size === undefined) {
    return value < 0n || signed
      ? refused(`Expected a size in bytes and signed: true, to write ${quoted(value)} with a sign`)
      : Result.succeed(`0x${value.toString(16)}` as const);
  }
  if (!(Number.isInteger(size) && size >= 1 && size <= WORD)) {
    return refused(`Expected a size from 1 to ${WORD} bytes, got ${quoted(size)}`);
  }
  const bits = size * 8;
  // what is left of it once cut to the size is the same number, or it does not fit
  if ((signed ? BigInt.asIntN(bits, value) : BigInt.asUintN(bits, value)) !== value) {
    return refused(`${quoted(value)} does not fit in ${signed ? "int" : "uint"}${bits}`);
  }
  const digits = BigInt.asUintN(bits, value).toString(16);
  return Result.succeed(`0x${digits.padStart(size * 2, "0")}` as const);
};

/**
 * A number as hex. With a `size`, it fills that many bytes, 1 to 32, as a `uint` of Solidity does,
 * or as an `int` with `signed: true`. With none, it has the digits it needs: `436n` is `0x1b4`.
 *
 * It fails when the number does not fit, and cuts nothing.
 */
export const fromBigInt = (
  value: bigint,
  options?:
    | { readonly size?: number; readonly signed?: false }
    | { readonly size: number; readonly signed: true },
): Effect.Effect<Hex, HexError> => Effect.fromResult(fromBigIntResult(value, options));

/** {@link toBigInt} as a `Result`, for callers that compose `Result`s. */
export const toBigIntResult = (
  hex: Hex,
  options?: { readonly signed?: boolean },
): Result.Result<bigint, HexError> => {
  if (!isHex(hex)) return invalidHex(hex);
  const value = hex.length === 2 ? 0n : BigInt(hex);
  return Result.succeed(options?.signed === true ? BigInt.asIntN(size(hex) * 8, value) : value);
};

/**
 * The number hex writes: `0x1b4` is `436n`, and no digit at all is `0n`. With `signed: true` the
 * first bit of its bytes is the sign, as in an `int` of Solidity that has as many: `0xff` is `-1n`.
 */
export const toBigInt = (
  hex: Hex,
  options?: { readonly signed?: boolean },
): Effect.Effect<bigint, HexError> => Effect.fromResult(toBigIntResult(hex, options));

/** Joins hex strings into one, each in the case it came in. */
export const concat = (...values: ReadonlyArray<Hex>): Hex => {
  let joined = "0x";
  for (let index = 0; index < values.length; index++) joined += values[index]!.slice(2);
  return joined as Hex;
};

/** The most bytes a text of hex holds: V8 has no string of more than 2^29 - 24 characters. */
const MOST_BYTES = 2 ** 28 - 13;

/**
 * The digits a value is filled up to. A size that is none, or that no text holds, fills nothing.
 */
const filled = (size: number): number => (size <= MOST_BYTES ? Math.trunc(size) * 2 : 0);

/** Zero bytes before the value, up to `size` bytes. A value as long or longer is as it is. */
export const padStart = (hex: Hex, size: number): Hex =>
  `0x${wholeBytes(hex.slice(2)).padStart(filled(size), "0")}`;

/** Zero bytes after the value, up to `size` bytes. A value as long or longer is as it is. */
export const padEnd = (hex: Hex, size: number): Hex =>
  `0x${wholeBytes(hex.slice(2)).padEnd(filled(size), "0")}`;

/**
 * The bytes from `start` up to `end`, `end` left out, as `Array.slice` counts them: from the end
 * when negative, and no further than there are. `slice(topic, -20)` is the last 20 bytes.
 */
export const slice = (hex: Hex, start: number = 0, end?: number): Hex =>
  `0x${wholeBytes(hex.slice(2)).slice(
    Math.trunc(start) * 2,
    end === undefined ? undefined : Math.trunc(end) * 2,
  )}`;

/** The value without the zero bytes it starts with: `0x` when it has no other. */
export const trimStart = (hex: Hex): Hex => {
  const digits = wholeBytes(hex.slice(2));
  let at = 0;
  while (digits.startsWith("00", at)) at += 2;
  return `0x${digits.slice(at)}`;
};

/** The value without the zero bytes it ends with: `0x` when it has no other. */
export const trimEnd = (hex: Hex): Hex => {
  const digits = wholeBytes(hex.slice(2));
  let end = digits.length;
  while (end > 0 && digits.startsWith("00", end - 2)) end -= 2;
  return `0x${digits.slice(0, end)}`;
};

// Bytes that are no UTF-8 throw. A byte order mark is kept, as the decoder of a string keeps it.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** {@link toUtf8} as a `Result`, for callers that compose `Result`s. */
export const toUtf8Result = (hex: Hex): Result.Result<string, HexError> =>
  Result.flatMap(toBytesResult(hex), (bytes) =>
    Result.try({
      try: () => utf8.decode(bytes),
      catch: () =>
        new HexError({
          reason: { _tag: "NotText" },
          value: hex,
          message: `Expected UTF-8 bytes, got ${typed(hex)}`,
        }),
    }),
  );

/** The text whose UTF-8 bytes these are. Bytes that are no UTF-8 fail. */
export const toUtf8 = (hex: Hex): Effect.Effect<string, HexError> =>
  Effect.fromResult(toUtf8Result(hex));
