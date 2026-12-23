/**
 * 32-byte hashes (blocks, transactions, storage roots, topics) and Keccak-256.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { Effect } from "effect";
import * as Hex from "./Hex.ts";

/** A 32-byte hash as hex. */
export type Hash = Hex.Hex;

/** The type of {@link schema}, under a name: the types built on it stay short. */
export interface schema extends Hex.schema {}

/** Schema for a 32-byte hash. It decodes to lowercase, so hashes compare with `===`. */
export const schema: schema = Hex.sized(32);

/**
 * Keccak-256 (the pre-standard SHA-3 variant used by Ethereum) of raw bytes. Those of a hex
 * string are hashed by {@link keccak256Hex}.
 */
export const keccak256 = (bytes: Uint8Array): Hash => Hex.fromBytes(keccak_256(bytes));

/** Keccak-256 of the bytes a hex string stands for, as Solidity hashes a `bytes`. */
export const keccak256Hex = (hex: Hex.Hex): Effect.Effect<Hash, Hex.InvalidHexError> =>
  Effect.map(Hex.toBytes(hex), keccak256);

const encoder = new TextEncoder();

/** Keccak-256 of a UTF-8 string, e.g. a function or event signature. */
export const keccak256Utf8 = (value: string): Hash => keccak256(encoder.encode(value));
