import { Layer } from "effect";
import type * as Call from "./Call.ts";
import { complete } from "./complete.ts";
import { direct as how } from "./direct.ts";
import { Reader } from "./Reader.ts";

/**
 * Layer: the reader that does not batch: each read is sent alone. No multicall is shipped with it.
 * Beside `Transport.bare`, a program that reads contracts ships no batching.
 *
 * `Call.all` on it is one read per call that is not kept, run concurrently, each at the block
 * said: at a tag that moves, as `"latest"`, two calls can be read at two blocks. A block named,
 * `Call.block(n)`, gives them one block.
 *
 * ```text
 * service   gives Call.Reader
 * RPC       eth_call, one per read not kept. The state of the chain alone: its plain method,
 *           eth_blockNumber, eth_chainId, eth_getBalance, eth_getBlockByNumber, or
 *           eth_getBlockByHash for a block named by its hash, then eth_getBlockByNumber
 *           with requireCanonical: true
 * ```
 */
export const direct: Layer.Layer<Call.Reader> = Layer.succeed(Reader)(complete(how));
