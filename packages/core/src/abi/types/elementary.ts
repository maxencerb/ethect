/** `bool` and `string`: the elementary types whose plain value is neither hex nor an integer. */
import { Schema } from "effect";
import { laidOut, word } from "../codec/layout.ts";
import { type Reference, reference, type Type } from "../Type.ts";

/** `bool`. */
export const bool: Type<boolean> = laidOut(Schema.Boolean, word("bool", "bool"));

/** `string`: a text, written in UTF-8. */
export const string: Reference<string> = reference(
  laidOut(Schema.String, { kind: "string", signature: "string", dynamic: true, headSize: 32 }),
);
