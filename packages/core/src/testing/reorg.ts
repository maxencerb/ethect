/**
 * A reorg on anvil: the last blocks of the chain are replaced by others.
 *
 * ```text
 * eth_getBlockByNumber("latest", false)     the time of the head
 * anvil_rollback(depth)                     the chain, without its last blocks
 * anvil_setNextBlockTimestamp(time + 1)     from the same parent, time and transactions, anvil
 *                                           mines the very same block again: the clock is moved
 * anvil_mine(depth)                         as many blocks, empty
 * ```
 */
import { Effect } from "effect";
import { ask } from "../internal/ask.ts";
import { rollback } from "../rpc/namespaces/anvil/history.ts";
import { mine } from "../rpc/namespaces/anvil/mining.ts";
import { setNextBlockTimestamp } from "../rpc/namespaces/anvil/time.ts";
import { getBlockByNumber } from "../rpc/namespaces/eth/blocks.ts";
import type { Error, Transport } from "../transport/service.ts";

/**
 * Replaces the last `depth` blocks by empty ones, at the same heights and with other hashes.
 * What they held is gone: neither mined nor pending.
 */
export const reorg = (depth: number): Effect.Effect<void, Error, Transport> =>
  Effect.gen(function* () {
    const head = yield* ask(getBlockByNumber("latest", false));
    yield* ask(rollback(depth));
    if (head !== null) yield* ask(setNextBlockTimestamp(head.timestamp + 1n));
    yield* ask(mine(depth));
  });
