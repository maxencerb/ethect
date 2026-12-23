import { Schema } from "effect";
import * as Hex from "../primitives/Hex.ts";
import type { Signed } from "./Siwe.ts";

/** The Schema of a `Signed`, for the body of a request. */
export const signedSchema: Schema.Codec<
  Signed,
  { readonly message: string; readonly signature: string }
> = Schema.Struct({ message: Schema.String, signature: Hex.schema });
