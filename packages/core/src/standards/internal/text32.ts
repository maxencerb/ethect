/**
 * Text in 32 bytes, as DSToken (MKR, SAI) answers `symbol` and `name`: UTF-8, then zeros. Not
 * exported: `Erc20` reads it beside a `string`, and nothing encodes with it.
 */
import { bytes32 } from "../../abi/types/fixedBytes.ts";
import { codecOf, make, Refusal, type Type } from "../../abi/Type.ts";
import * as Hex from "../../primitives/Hex.ts";

// a byte that is no UTF-8 throws: 32 bytes of 0xff are no text
const decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * The text of a word: its bytes up to the first zero, UTF-8, and only zeros after. Anything
 * else is refused: an integer, an address or the start of a string a token answered is no text.
 */
const textOf = (word: Hex.Hex): string | Refusal => {
  // a word bytes32 decoded: always 32 bytes of hex
  const bytes = (Hex.toBytesResult(word) as { readonly success: Uint8Array }).success;
  const end = bytes.indexOf(0);
  const text = end === -1 ? bytes : bytes.subarray(0, end);
  if (end !== -1 && bytes.subarray(end).some((byte) => byte !== 0)) {
    return new Refusal(`32 bytes are no text: a byte other than zero follows its end, in ${word}`);
  }
  try {
    return decoder.decode(text);
  } catch {
    return new Refusal(`32 bytes are no text: they are not UTF-8, in ${word}`);
  }
};

export const text32: Type<string> = make({
  layout: codecOf(bytes32).layout,
  // never reached: `Abi.oneOf` encodes with its first type, and this one is not exported
  toPlain: () => new Refusal("Text in 32 bytes is read only"),
  fromPlain: (plain) => textOf(plain as Hex.Hex),
  same: false,
  source: { kind: "elementary" },
});
