import { shake256 } from "@noble/hashes/sha3.js";
import { Result } from "effect";
import * as Hex from "../../primitives/Hex.ts";
import type { Signed, Unsigned } from "../FrameTx.ts";
import type { FrameTxInvalid } from "./errors.ts";
import { check } from "./rules.ts";
import { preimage } from "./wire.ts";

/**
 * The hash of a transaction, in the two sizes a key signs. The one of 32 bytes is how the other
 * starts, and what a node knows the transaction by. The proofs are not in it.
 */
export const hashes = (
  tx: Unsigned | Signed,
): Result.Result<Readonly<Record<32 | 40, Hex.Hex>>, FrameTxInvalid> =>
  Result.map(check(tx), (tx) => {
    const wide = shake256(preimage(tx), { dkLen: 40 });
    return { 32: Hex.fromBytes(wide.subarray(0, 32)), 40: Hex.fromBytes(wide) };
  });
