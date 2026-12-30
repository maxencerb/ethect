import { Context } from "effect";
import type * as Call from "./Call.ts";
import { READER } from "./key.ts";

// Their types are declared in the file of their module, `Call`, which gives the value under
// the name of its type.
export type { Request } from "./Call.ts";
export type Reader = Call.Reader;

/**
 * What reads calls: a service with no default. A layer gives one: `Transport.layer`,
 * `Call.batching`, `Call.direct` or `Call.reader`. Nothing that reads is imported with it: a
 * definition can name it and ship no reader.
 */
export const Reader: Context.Service<Reader, Reader> = Context.Service<Reader, Reader>(READER);

/** The readers that keep a group on one chain themselves when they split it. */
export const batching = Symbol();
