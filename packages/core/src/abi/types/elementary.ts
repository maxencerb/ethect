/** `bool` and `string`: the elementary types whose plain value is neither hex nor an integer. */
import { word } from "../codec/layout.ts";
import { type Reference, Refusal, reference, type Type } from "../Type.ts";
import { elementary } from "./make.ts";

/** `bool`. */
export const bool: Type<boolean> = elementary(word("bool", "bool"), (value) =>
  typeof value === "boolean" ? value : new Refusal("Expected boolean"),
);

/** `string`: a text, written in UTF-8. */
export const string: Reference<string> = reference(
  elementary({ kind: "string", signature: "string", dynamic: true, headSize: 32 }, (value) =>
    typeof value === "string" ? value : new Refusal("Expected string"),
  ),
);
