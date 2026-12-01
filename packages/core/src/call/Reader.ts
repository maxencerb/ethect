import { Context } from "effect";
import { reader } from "./batching/reader.ts";
import type * as Call from "./Call.ts";

// Their types are declared in the file of their module, `Call`, which gives the value under
// the name of its type.
export type { Request } from "./Call.ts";
export type Reader = Call.Reader;

export const Reader: Context.Reference<Reader> = Context.Reference<Reader>(
  "@ethect/core/Call/Reader",
  { defaultValue: () => reader },
);
