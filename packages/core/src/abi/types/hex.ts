/** The types whose plain value is hex: `address`, `bytes` and `bytesN`. */
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { word } from "../codec/layout.ts";
import { type Reference, Refusal, reference, type Type } from "../Type.ts";
import { elementary } from "./make.ts";

/**
 * Whether a value is `0x` and `length` characters in all, each after the prefix
 * a hex digit, lowercase only when `lower`.
 */
const isHex = (value: unknown, length: number, lower: boolean): value is Hex.Hex => {
  if (typeof value !== "string" || value.length !== length) return false;
  if (value.charCodeAt(0) !== 48 || value.charCodeAt(1) !== 120) return false;
  for (let index = 2; index < length; index++) {
    const code = value.charCodeAt(index);
    const digit =
      (code >= 48 && code <= 57) ||
      (code >= 97 && code <= 102) ||
      (!lower && code >= 65 && code <= 70);
    if (!digit) return false;
  }
  return true;
};

// what is no text is refused as its Schema refuses it: before the hex is looked at. A refusal
// is made each time: where it is found is written into it
const notText = () => new Refusal("Expected string");

/** `address`. Lowercase only, as an `Address.Address` is. */
export const address: Type<Address.Address> = elementary(word("address", "address"), (value) =>
  isHex(value, 42, true)
    ? value
    : typeof value === "string"
      ? new Refusal("Expected an address made by `Address.make` or `Address.makeUnsafe`")
      : notText(),
);

/** `bytes`: any number of whole bytes. */
export const bytes: Reference<Hex.Hex> = reference(
  elementary({ kind: "bytes", signature: "bytes", dynamic: true, headSize: 32 }, (value) =>
    typeof value !== "string"
      ? notText()
      : value.length % 2 === 0 && isHex(value, value.length, false)
        ? value
        : new Refusal("Expected hex of whole bytes"),
  ),
);

/** `bytesN`: exactly `size` bytes. */
export const fixedBytes = (size: number): Type<Hex.Hex> => {
  const expected = `Expected ${size} ${size === 1 ? "byte" : "bytes"} of hex`;
  return elementary({ ...word("fixedBytes", `bytes${size}`), size }, (value) =>
    isHex(value, 2 + size * 2, false)
      ? value
      : typeof value === "string"
        ? new Refusal(expected)
        : notText(),
  );
};
