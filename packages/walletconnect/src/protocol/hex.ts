/** Hex as WalletConnect writes it: lowercase, with no `0x`. */
import { Result } from "effect";
import * as Hex from "effect/encoding/Hex";
import * as Keys from "./keys.ts";

/** The 32 bytes of a key, a public key or a topic, or `undefined` for any other text. */
export const bytes32 = (text: string): Uint8Array | undefined => {
  const bytes = Result.getOrUndefined(Hex.decode(text));
  return bytes?.length === 32 ? bytes : undefined;
};

/** A key, as it is kept in a store. */
export const keyOf = (text: string): Keys.Key | undefined => {
  const bytes = bytes32(text);
  return bytes === undefined ? undefined : Keys.make(bytes);
};
