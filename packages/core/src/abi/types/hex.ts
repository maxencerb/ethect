/** The types whose plain value is hex: `address`, `bytes` and `bytesN`. */
import { Schema } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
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

/** `address`. Lowercase only, as an `Address.Address` is. */
export const address: Type<Address.Address> = matching(
  word("address", "address"),
  "[0-9a-f]{40}",
  "an address, 20 bytes of lowercase hex",
  "",
).pipe(Schema.brand("Address"));

/** `bytes`: any number of whole bytes. */
export const bytes: Reference<Hex.Hex> = reference(
  matching(
    { kind: "bytes", signature: "bytes", dynamic: true, headSize: 32 },
    "(?:[0-9a-f]{2})*",
    "hex of whole bytes",
    "i",
  ),
);

/** `bytesN`: exactly `size` bytes. */
export const fixedBytes = (size: number): Type<Hex.Hex> =>
  matching(
    { ...word("fixedBytes", `bytes${size}`), size },
    `[0-9a-f]{${size * 2}}`,
    `${size} ${size === 1 ? "byte" : "bytes"} of hex`,
    "i",
  );
