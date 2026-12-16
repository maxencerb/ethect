/**
 * Text in 32 bytes, as DSToken (MKR, SAI) answers `symbol` and `name`: UTF-8, then zeros. Not
 * exported: `Erc20` reads it beside a `string`, and nothing encodes with it.
 */
import { bytes32 } from "../../abi/types/fixedBytes.ts";
import { codecOf, make, Refusal, type Type } from "../../abi/Type.ts";
import * as Hex from "../../primitives/Hex.ts";

// a byte that is no UTF-8 throws: 32 bytes of 0xff are no text. A byte order mark is kept, as
// the decoder of a string keeps it
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Why a word, or a value to write, is no text in 32 bytes. */
const refused = (what: unknown) => new Refusal(`No text in 32 bytes: ${what as string}`);

/**
 * The text of a word: its bytes up to the first zero, UTF-8, and only zeros after. Anything
 * else is refused: an integer, an address or the start of a string a token answered is no text.
 */
const textOf = (word: Hex.Hex): string | Refusal => {
  // a word bytes32 decoded: always 32 bytes of hex
  const bytes = (Hex.toBytesResult(word) as { readonly success: Uint8Array }).success;
  const end = bytes.indexOf(0);
  try {
    return end === -1 || bytes.subarray(end).every((byte) => byte === 0)
      ? decoder.decode(bytes.subarray(0, end === -1 ? 32 : end))
      : refused(word);
  } catch {
    return refused(word);
  }
};

export const text32: Type<string> = make({
  layout: codecOf(bytes32).layout,
  // never reached: `Abi.oneOf` encodes with its first type, and this one is not exported
  toPlain: refused,
  fromPlain: (plain) => textOf(plain as Hex.Hex),
  same: false,
  source: { kind: "elementary" },
});
