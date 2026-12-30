import { TransportError } from "../errors/TransportError.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";

/** What a read fails with when the node does not have the block it is about. */
export const noBlock = (block: BlockId.BlockId) =>
  new TransportError({
    reason: { _tag: "MalformedResponse", body: null },
    message: `The node has no block ${typeof block !== "object" ? block : "blockHash" in block ? block.blockHash : block.blockNumber}`,
  });
