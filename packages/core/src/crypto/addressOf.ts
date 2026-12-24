import { keccak_256 } from "@noble/hashes/sha3.js";
import type * as Address from "../primitives/Address.ts";
import * as Hex from "../primitives/Hex.ts";

/**
 * The address a hash ends with, its last 20 bytes: that of a public key, or of a contract by who
 * creates it.
 */
export const addressOf = (hashed: Uint8Array): Address.Address =>
  Hex.fromBytes(keccak_256(hashed).subarray(12)) as Address.Address;
