import { Layer } from "effect";
import type * as Call from "../Call.ts";
import { complete } from "../complete.ts";
import { Reader } from "../Reader.ts";
import { make } from "./reader.ts";

// Declared in the file of its module, `Call`.
export type { Batching } from "../Call.ts";

/**
 * Layer: the reader that merges reads into multicalls, tuned: how long a group waits, how many
 * calls and bytes one `eth_call` carries, which aggregator. `Transport.layer` gives it untuned.
 *
 * ```text
 * service   gives Call.Reader
 * RPC       eth_call to Multicall3 aggregate3, one per window and block.
 *           With from, gas or an override, or Call.unbatched: an eth_call of its own
 * ```
 */
export const batching = (options: Call.Batching = {}): Layer.Layer<Call.Reader> =>
  Layer.succeed(Reader)(complete(make(options)));
