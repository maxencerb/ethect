/**
 * Text in 32 bytes, as DSToken (MKR, SAI) answers `symbol` and `name`: UTF-8, then zeros. Not
 * exported: `Erc20` reads it beside a `string`, and nothing encodes with it.
 */
import { Result } from "effect";
import { bytes32 } from "../../abi/types/fixedBytes.ts";
import { codecOf, make, Refusal, type Type } from "../../abi/Type.ts";
import * as Hex from "../../primitives/Hex.ts";

/** Why a word, or a value to write, is no text in 32 bytes. */
const refused = (what: unknown) => new Refusal(`No text in 32 bytes: ${what as string}`);

/**
 * The text of a word: its bytes up to the first zero, UTF-8, and only zeros after. Anything
 * else is refused: an integer, an address or the start of a string a token answered is no text.
 */
const textOf = (word: Hex.Hex): string | Refusal => {
  const text = Hex.toUtf8Result(Hex.trimEnd(word));
  return Result.isSuccess(text) && !text.success.includes("\0") ? text.success : refused(word);
};

export const text32: Type<string> = make({
  layout: codecOf(bytes32).layout,
  // never reached: `Abi.oneOf` encodes with its first type, and this one is not exported
  toPlain: refused,
  fromPlain: (plain) => textOf(plain as Hex.Hex),
  same: false,
  source: { kind: "elementary" },
});
