/** The blocks a watcher follows, as they are read from a node. */
import { Effect, Schema } from "effect";
import { ask } from "../internal/ask.ts";
import type { _ } from "../internal/names.ts";
import { nullish } from "../internal/schema.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as Method from "../rpc/Method.ts";
import * as BlockId from "../rpc/shapes/BlockId.ts";
import type { Head } from "./Block.ts";

// Declared in the file of its module, `Block`.
export type { Head } from "./Block.ts";

const fields = Schema.Struct({
  hash: Schema.NullOr(Hash.schema),
  parentHash: Hash.schema,
  number: Schema.NullOr(Quantity.schema),
  timestamp: Quantity.schema,
  baseFeePerGas: nullish(Quantity.schema),
});

/**
 * What is read of a block to know where the chain is. The fields are those of `Block.headerSchema`;
 * the rest of the block is left unread: the hashes of its transactions alone are hundreds.
 */
export interface Header extends Schema.Schema.Type<typeof fields> {}

const header = Schema.NullOr(fields);
const headerByHash = Method.make<[blockHash: _, full: _]>()(
  "eth_getBlockByHash",
  [Hash.schema, Schema.Literal(false)],
  header,
);
const headerByNumber = Method.make<[block: _, full: _]>()(
  "eth_getBlockByNumber",
  [BlockId.numberOrTagSchema, Schema.Literal(false)],
  header,
);

/** The block that a node gives for a number or a tag, whatever its number: `eth_getBlockByNumber`. */
export const givenFor = (block: BlockId.NumberOrTag) => ask(headerByNumber(block, false));

/** A block as a watcher gets it. A pending block has no hash yet: it is none. */
export const fromBlock = (block: Header | null): Head | undefined =>
  block === null || block.hash === null || block.number === null
    ? undefined
    : {
        number: block.number,
        hash: block.hash,
        parentHash: block.parentHash,
        timestamp: block.timestamp,
        ...(block.baseFeePerGas !== undefined && { baseFeePerGas: block.baseFeePerGas }),
      };

/** The block at the head of the chain: `eth_getBlockByNumber("latest")`. */
export const latest = Effect.map(givenFor("latest"), fromBlock);

/**
 * The block at a height: `eth_getBlockByNumber`. None when the node has no block there, and when it
 * answers with the block of another height.
 */
export const byNumber = (number: bigint) =>
  Effect.map(givenFor(number), (block) => {
    const head = fromBlock(block);
    return head?.number === number ? head : undefined;
  });

/**
 * A block by its hash: `eth_getBlockByHash`. None when the node does not know it, and when it
 * answers with another one.
 */
export const byHash = (hash: Hash.Hash) =>
  Effect.map(ask(headerByHash(hash, false)), (block) => {
    const head = fromBlock(block);
    return head?.hash === hash ? head : undefined;
  });
