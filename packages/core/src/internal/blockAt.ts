/** The header of a block named in any way, and its number: what reads of the chain start from. */
import { Effect, Schema } from "effect";
import * as Hash from "../primitives/Hash.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as Method from "../rpc/Method.ts";
import { blockNumber } from "../rpc/namespaces/eth/client.ts";
import * as BlockId from "../rpc/shapes/BlockId.ts";
import type { Error, Transport } from "../transport/service.ts";
import { ask } from "./ask.ts";
import type { _ } from "./names.ts";
import { noBlock } from "./noBlock.ts";
import { nullish } from "./schema.ts";

/**
 * What a read takes of a block: its hash and number, which a pending block does not have yet,
 * its timestamp, its gas limit, and where the chain has them its base fee and the hash that says it
 * runs Glamsterdam. The fields are those of `Block.headerSchema`; the rest of the block is left
 * unread.
 */
const header = Schema.NullOr(
  Schema.Struct({
    hash: Schema.NullOr(Hash.schema),
    number: Schema.NullOr(Quantity.schema),
    gasLimit: Quantity.schema,
    timestamp: Quantity.schema,
    baseFeePerGas: nullish(Quantity.schema),
    blockAccessListHash: nullish(Hash.schema),
  }),
);
const headerByHash = Method.make<[blockHash: _, full: _]>()(
  "eth_getBlockByHash",
  [Hash.schema, Schema.Literal(false)],
  header,
);
export const headerByNumber = Method.make<[block: _, full: _]>()(
  "eth_getBlockByNumber",
  [BlockId.numberOrTagSchema, Schema.Literal(false)],
  header,
);

/**
 * The block a read is at: `eth_getBlockByNumber`, or `eth_getBlockByHash` for one named by its
 * hash.
 */
export const blockAt = (block: BlockId.BlockId) =>
  ask(
    typeof block !== "object"
      ? headerByNumber(block, false)
      : "blockHash" in block
        ? headerByHash(block.blockHash, false)
        : headerByNumber(block.blockNumber, false),
  ).pipe(
    Effect.flatMap((found) =>
      found === null ? Effect.fail(noBlock(block)) : Effect.succeed(found),
    ),
  );

/**
 * The number of a block. One named by its number is not asked for, `"latest"` is
 * `eth_blockNumber`, and any other is read as {@link blockAt} reads it.
 */
export const numberOf = (block: BlockId.BlockId): Effect.Effect<bigint, Error, Transport> => {
  if (typeof block === "bigint") return Effect.succeed(block);
  if (block === "latest") return ask(blockNumber());
  if (typeof block === "object" && "blockNumber" in block) return Effect.succeed(block.blockNumber);
  return Effect.flatMap(blockAt(block), ({ number }) =>
    // a block that is not mined yet has no number
    number === null ? Effect.fail(noBlock(block)) : Effect.succeed(number),
  );
};
