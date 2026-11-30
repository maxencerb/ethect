/** The blocks a watcher follows, as they are read from a node. */
import { Effect } from "effect";
import { ask } from "../internal/ask.ts";
import type * as Hash from "../primitives/Hash.ts";
import { getBlockByHash, getBlockByNumber } from "../rpc/namespaces/eth/blocks.ts";
import type * as Block from "../rpc/shapes/chain/Block.ts";

/** What a watcher needs of a block: where it is, and what it follows. */
export interface Head {
  readonly number: bigint;
  readonly hash: Hash.Hash;
  readonly parentHash: Hash.Hash;
  readonly timestamp: bigint;
}

/** A block as a watcher gets it. A pending block has no hash yet: it is none. */
export const fromBlock = (block: Block.Header | null): Head | undefined =>
  block === null || block.hash === null || block.number === null
    ? undefined
    : {
        number: block.number,
        hash: block.hash,
        parentHash: block.parentHash,
        timestamp: block.timestamp,
      };

/** The block at the head of the chain: `eth_getBlockByNumber("latest")`. */
export const latest = Effect.map(ask(getBlockByNumber("latest", false)), fromBlock);

/** The block at a height: `eth_getBlockByNumber`. None when the node has no block there. */
export const byNumber = (number: bigint) =>
  Effect.map(ask(getBlockByNumber(number, false)), fromBlock);

/** A block by its hash: `eth_getBlockByHash`. None when the node does not know it. */
export const byHash = (hash: Hash.Hash) => Effect.map(ask(getBlockByHash(hash, false)), fromBlock);
