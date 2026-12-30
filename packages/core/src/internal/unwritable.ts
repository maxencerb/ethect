/**
 * Why a call cannot be written word by word, for what writes the bytes of a batch by hand. A word
 * holds the last 256 bits of any integer, and an address of another length moves all that comes
 * after it: the bytes would be those of other calls.
 */
import type * as Call from "../call/Call.ts";
import * as Hex from "../primitives/Hex.ts";
import { quoted, typed } from "./quoted.ts";

const ADDRESS = /^0x[\da-f]{40}$/i;

/** What is wrong with a call, after its name in a sentence. Nothing for a call that fits. */
export const unwritable = ({ to, value, data }: Call.Encoded): string | undefined => {
  if (to !== undefined && !ADDRESS.test(to)) return `is to ${typed(to)}, which is no address`;
  if (typeof value !== "bigint" || BigInt.asUintN(256, value) !== value) {
    return `sends ${quoted(value)} wei, which is no uint256`;
  }
  return Hex.isHex(data) && data.length % 2 === 0
    ? undefined
    : "has data that is not whole bytes of hex";
};
