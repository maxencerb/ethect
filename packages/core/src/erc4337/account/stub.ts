import type * as Hex from "../../primitives/Hex.ts";

/**
 * What an estimate has in the place of the signature of a key: one that recovers an address,
 * which owns nothing. An account refuses it, and does not revert on it.
 */
export const STUB: Hex.Hex =
  "0xfffffffffffffffffffffffffffffff0000000000000000000000000000000007aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1c";
