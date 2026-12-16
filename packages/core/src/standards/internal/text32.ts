/**
 * Text in 32 bytes, as DSToken (MKR, SAI) answers `symbol` and `name`: the bytes before the
 * first zero byte, as UTF-8. Not exported: `Erc20` reads it beside a `string`.
 */
import { bytes32 } from "../../abi/types/fixedBytes.ts";
import { codecOf, make, type Type } from "../../abi/Type.ts";
import * as Hex from "../../primitives/Hex.ts";

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** The text before the first zero byte of a word. */
const textOf = (word: Hex.Hex): string => {
  // a word bytes32 decoded: always 32 bytes of hex
  const bytes = (Hex.toBytesResult(word) as { readonly success: Uint8Array }).success;
  const end = bytes.indexOf(0);
  return decoder.decode(end === -1 ? bytes : bytes.subarray(0, end));
};

/** The word of a text: its bytes, then zeros. A text longer than 32 bytes is refused as bytes32 refuses it. */
const wordOf = (text: string): Hex.Hex => {
  const bytes = encoder.encode(text);
  const word = new Uint8Array(Math.max(32, bytes.length));
  word.set(bytes);
  return Hex.fromBytes(word);
};

const word = codecOf(bytes32);

// what `bytes32.pipe(Abi.map(…))` makes, without shipping `Abi.map` to every program of `Erc20`
export const text32: Type<string> = make({
  layout: word.layout,
  // a word of more than 32 bytes is refused as bytes32 refuses it
  toPlain: (text) => word.toPlain(wordOf(text as string)),
  fromPlain: (plain) => textOf(plain as Hex.Hex),
  same: false,
  source: { kind: "map", from: bytes32, decode: textOf, encode: wordOf, fails: false },
});
