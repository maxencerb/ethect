/**
 * 32-byte hashes (blocks, transactions, storage roots, topics), Keccak-256 and SHA-256.
 */
import { sha256 as sha2 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { Effect, Result } from "effect";
import * as Bytes from "../crypto/bytes.ts";
import { typed } from "../internal/quoted.ts";
import * as Hex from "./Hex.ts";

/** A 32-byte hash as hex. */
export type Hash = Hex.Hex;

/** The type of {@link schema}, under a name: the types built on it stay short. */
export interface schema extends Hex.schema {}

/** Schema for a 32-byte hash. It decodes to lowercase, so hashes compare with `===`. */
export const schema: schema = Hex.sized(32);

/**
 * Whether `u` is a 32-byte hash, in any case. A hash is compared in lowercase: {@link make}
 * turns what passes into one.
 */
export const isHash = (u: unknown): u is Hash => Hex.isHex(u) && u.length === 66;

/** Pure variant of {@link make}, for callers that compose `Result`s. */
export const makeResult = (value: string): Result.Result<Hash, Hex.Error> =>
  isHash(value)
    ? Result.succeed(value.toLowerCase() as Hash)
    : Result.fail(
        new Hex.Error({
          reason: { _tag: Hex.isHex(value) ? "Length" : "Characters" },
          value,
          message: `Expected a 0x-prefixed 32-byte hash, got ${typed(value)}`,
        }),
      );

/** Validates a hash, one that a person pasted for example, and gives it in lowercase. */
export const make = (value: string): Effect.Effect<Hash, Hex.Error> =>
  Effect.fromResult(makeResult(value));

/**
 * The hash of a constant written in the source, such as the id of a market: validated as
 * {@link make} validates it, and in lowercase. What is no hash **throws** the `Hex.Error`, when the
 * module loads. A hash that comes from outside goes through {@link make}.
 */
export const makeUnsafe = (value: string): Hash => Result.getOrThrow(makeResult(value));

/**
 * 32 bytes of zero: what a mapping gives for a key it does not have, and the parent of the first
 * block of a chain.
 */
export const zero: Hash = "0x0000000000000000000000000000000000000000000000000000000000000000";

/**
 * Keccak-256 (the pre-standard SHA-3 variant used by Ethereum) of raw bytes. Those of a hex
 * string are hashed by {@link keccak256Hex}.
 */
export const keccak256 = (bytes: Uint8Array): Hash => Hex.fromBytes(keccak_256(bytes));

/**
 * Keccak-256 of the bytes a hex string stands for, as Solidity hashes a `bytes`. Two digits are a
 * byte: an odd number of them fails.
 */
export const keccak256Hex = (hex: Hex.Hex): Effect.Effect<Hash, Hex.Error> =>
  Effect.map(Effect.fromResult(Bytes.wholeResult(hex)), keccak256);

const encoder = new TextEncoder();

/** Keccak-256 of a UTF-8 string, e.g. a function or event signature. */
export const keccak256Utf8 = (value: string): Hash => keccak256(encoder.encode(value));

/**
 * SHA-256 of raw bytes: what the precompile `sha256` of Solidity gives. Ethereum itself hashes
 * with {@link keccak256}.
 */
export const sha256 = (bytes: Uint8Array): Hash => Hex.fromBytes(sha2(bytes));

/**
 * SHA-256 of the bytes a hex string stands for. Two digits are a byte: an odd number of them
 * fails.
 */
export const sha256Hex = (hex: Hex.Hex): Effect.Effect<Hash, Hex.Error> =>
  Effect.map(Effect.fromResult(Bytes.wholeResult(hex)), sha256);
