/** The header of a block named in any way, and its number: what reads of the chain start from. */
import { Effect, Schema } from "effect";
import * as Hash from "../primitives/Hash.ts";
import * as Quantity from "../primitives/Quantity.ts";
import { blockNumber } from "../rpc/namespaces/eth/client.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import { ask } from "./ask.ts";
import { headerByHash, headerByNumber } from "./headers.ts";
import { noBlock } from "./noBlock.ts";
import { nullish } from "./schema.ts";

/**
 * What a read takes of a block: its hash and number, which a pending block does not have yet,
 * its timestamp, its gas limit, and where the chain has them its base fee and the hash that says it
 * runs Glamsterdam. The fields are those of `Block.headerSchema`; the rest of the block is left
 * unread.
 */
const header = Schema.Struct({
  hash: Schema.NullOr(Hash.schema),
  number: Schema.NullOr(Quantity.schema),
  gasLimit: Quantity.schema,
  timestamp: Quantity.schema,
  baseFeePerGas: nullish(Quantity.schema),
  blockAccessListHash: nullish(Hash.schema),
});
const byHash = headerByHash(header);
export const byNumber = headerByNumber(header);

/** An absent block is an answer for Call.blockHash. A different block never is. */
export const atNumber = (block: BlockId.NumberOrTag) =>
  Effect.flatMap(ask(byNumber(block, false)), (found) =>
    found && typeof block === "bigint" && found.number !== block
      ? Effect.fail(noBlock(block))
      : Effect.succeed(found),
  );

/** A node may keep a block it replaced. To check a hash, ask for the header at its height too. */
const atHash = Effect.fnUntraced(function* (
  block: Extract<BlockId.BlockId, { blockHash: Hash.Hash }>,
) {
  const found = yield* ask(byHash(block.blockHash, false));
  if (
    found?.hash !== block.blockHash.toLowerCase() ||
    found.number === null ||
    (block.requireCanonical && (yield* atNumber(found.number))?.hash !== found.hash)
  )
    return yield* Effect.fail(noBlock(block));
  return found;
});

/** The header of a read, by number, tag or hash. */
export const blockAt = (block: BlockId.BlockId) =>
  typeof block === "object" && "blockHash" in block
    ? atHash(block)
    : Effect.flatMap(atNumber(typeof block === "object" ? block.blockNumber : block), (found) =>
        found === null ? Effect.fail(noBlock(block)) : Effect.succeed(found),
      );

/** Pins a tag before a group is split. A block named by its number needs no request. */
export const numberOf = (block: BlockId.NumberOrTag | { readonly blockNumber: bigint }) =>
  typeof block !== "string"
    ? Effect.succeed(typeof block === "object" ? block.blockNumber : block)
    : block === "latest"
      ? ask(blockNumber())
      : Effect.flatMap(ask(byNumber(block, false)), (found) =>
          found?.number == null ? Effect.fail(noBlock(block)) : Effect.succeed(found.number),
        );
