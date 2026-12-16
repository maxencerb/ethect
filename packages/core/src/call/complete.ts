/**
 * A reader, from how its requests reach the node: the read of a call goes with it, so that a
 * call run as an effect finds all it needs in the reader of its context. The read is the same
 * for every reader: this is the one place it is given.
 */
import { Layer } from "effect";
import type * as Call from "./Call.ts";
import { readBy } from "./read.ts";
import { Reader } from "./Reader.ts";

/** How a reader's requests reach the node: what a reader of your own is made of. */
export type How = Omit<Call.Reader, "read">;

/** A reader: how its requests reach the node, and the read of a call. */
export const complete = (how: How): Call.Reader => ({ ...how, read: readBy(how) });

/**
 * A reader of your own, from how a request reaches the node: another aggregator, a reader a
 * test counts the requests of. `call` reads one request, `callMany` several at once.
 *
 * ```text
 * service   gives Call.Reader
 * RPC       what `call` and `callMany` send
 * ```
 */
export const reader = (how: How): Layer.Layer<Call.Reader> => Layer.succeed(Reader)(complete(how));
