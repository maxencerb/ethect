/** The types whose plain value is hex: `address`, `bytes` and `bytesN`. */
import { Schema } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { direct, REFUSED, SAME } from "../codec/direct.ts";
import { laidOut, word } from "../codec/layout.ts";
import { type Layout, type Reference, reference, type Type } from "../Type.ts";

/** Hex whose digits match `digits`, a pattern written for lowercase. */
const matching = (layout: Layout, digits: string, expected: string, flags: "" | "i") =>
  laidOut(Schema.String, layout)
    .check(
      Schema.isPattern(new RegExp(`^0x${digits}$`, flags), {
        expected,
        // what the schema generates is lowercase, as what it decodes is
        arbitraryConstraint: { patterns: [{ source: `^0x${digits}$`, flags: "" }] },
      }),
    )
    // the pattern has already established what the type says
    .pipe(Schema.refine((value): value is Hex.Hex => value.startsWith("0x")));

/**
 * Whether a value is `0x` and `length` characters in all, each after the prefix
 * a hex digit, lowercase only when `lower`: what the pattern of `matching` and
 * the refinement after it take.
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

/** `address`. Lowercase only, as an `Address.Address` is. */
export const address: Type<Address.Address> = direct(
  matching(
    word("address", "address"),
    "[0-9a-f]{40}",
    "an address, 20 bytes of lowercase hex",
    "",
  ).pipe(Schema.brand("Address")),
  { toPlain: (value) => (isHex(value, 42, true) ? value : REFUSED), fromPlain: SAME },
);

/** `bytes`: any number of whole bytes. */
export const bytes: Reference<Hex.Hex> = reference(
  direct(
    matching(
      { kind: "bytes", signature: "bytes", dynamic: true, headSize: 32 },
      "(?:[0-9a-f]{2})*",
      "hex of whole bytes",
      "i",
    ),
    {
      toPlain: (value) =>
        typeof value === "string" && value.length % 2 === 0 && isHex(value, value.length, false)
          ? value
          : REFUSED,
      fromPlain: SAME,
    },
  ),
);

/** `bytesN`: exactly `size` bytes. */
export const fixedBytes = (size: number): Type<Hex.Hex> =>
  direct(
    matching(
      { ...word("fixedBytes", `bytes${size}`), size },
      `[0-9a-f]{${size * 2}}`,
      `${size} ${size === 1 ? "byte" : "bytes"} of hex`,
      "i",
    ),
    { toPlain: (value) => (isHex(value, 2 + size * 2, false) ? value : REFUSED), fromPlain: SAME },
  );
