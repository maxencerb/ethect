/** `bool` and `string`: the elementary types whose plain value is neither hex nor an integer. */
import { Schema } from "effect";
import { direct, REFUSED, SAME } from "../codec/direct.ts";
import { laidOut, word } from "../codec/layout.ts";
import { type Reference, reference, type Type } from "../Type.ts";

/** `bool`. */
export const bool: Type<boolean> = direct(laidOut(Schema.Boolean, word("bool", "bool")), {
  toPlain: (value) => (typeof value === "boolean" ? value : REFUSED),
  fromPlain: SAME,
});

/** `string`: a text, written in UTF-8. */
export const string: Reference<string> = reference(
  direct(
    laidOut(Schema.String, { kind: "string", signature: "string", dynamic: true, headSize: 32 }),
    { toPlain: (value) => (typeof value === "string" ? value : REFUSED), fromPlain: SAME },
  ),
);
