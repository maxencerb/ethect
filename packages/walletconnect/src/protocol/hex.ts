/** Hex as WalletConnect writes it: lowercase, with no `0x`. */
import { hexToBytes } from "@noble/hashes/utils.js";
import * as Keys from "./keys.ts";

const HEX32 = /^[0-9a-f]{64}$/i;

/** The 32 bytes of a key, a public key or a topic, or `undefined` for any other text. */
export const bytes32 = (text: string): Uint8Array | undefined =>
  HEX32.test(text) ? hexToBytes(text) : undefined;

/** A key, as it is kept in a store. */
export const keyOf = (text: string): Keys.Key | undefined => {
  const bytes = bytes32(text);
  return bytes === undefined ? undefined : Keys.make(bytes);
};
