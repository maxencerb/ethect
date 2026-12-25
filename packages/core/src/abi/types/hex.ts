/** The types whose plain value is hex: `address`, `bytes` and `bytesN`. */
import { Result } from "effect";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import { word } from "../codec/layout.ts";
import { type Reference, Refusal, reference, type Type } from "../Type.ts";
import { elementary } from "./make.ts";

const LOWER = /^0x[0-9a-f]*$/;
const EITHER = /^0x[0-9a-fA-F]*$/;

// what is no text is refused as its Schema refuses it: before the hex is looked at. A refusal
// is made each time: where it is found is written into it
const notText = () => new Refusal("Expected string");

/** `address`. Lowercase only, as an `Address.Address` is. */
export const address: Type<Address.Address> = elementary(word("address", "address"), (value) =>
  typeof value !== "string"
    ? notText()
    : value.length === 42 && LOWER.test(value)
      ? value
      : new Refusal("Expected an address made by `Address.make` or `Address.makeUnsafe`"),
);

/**
 * Whether a text is `0x` and hex digits. A long one, such as the code of a contract, is decoded to
 * know: past a thousand characters that costs less than a pattern, and much less where the engine
 * reads hex itself.
 */
const isHex = (value: string): boolean =>
  value.length > 1024 ? Result.isSuccess(Hex.toBytesResult(value)) : EITHER.test(value);

/** `bytes`: any number of whole bytes. */
export const bytes: Reference<Hex.Hex> = reference(
  elementary({ kind: "bytes", signature: "bytes", dynamic: true, headSize: 32 }, (value) =>
    typeof value !== "string"
      ? notText()
      : value.length % 2 === 0 && isHex(value)
        ? value
        : new Refusal("Expected hex of whole bytes"),
  ),
);

/** `bytesN`: exactly `size` bytes. */
export const fixedBytes = (size: number): Type<Hex.Hex> => {
  const expected = `Expected ${size} ${size === 1 ? "byte" : "bytes"} of hex`;
  return elementary({ ...word("fixedBytes", `bytes${size}`), size }, (value) =>
    typeof value !== "string"
      ? notText()
      : value.length === 2 + size * 2 && EITHER.test(value)
        ? value
        : new Refusal(expected),
  );
};
