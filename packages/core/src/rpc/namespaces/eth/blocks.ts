/** `eth_` methods that read blocks, their headers and their receipts. */
import { type Effect, Schema } from "effect";
import * as Block from "../../shapes/chain/Block.ts";
import * as BlockAccessList from "../../shapes/chain/BlockAccessList.ts";
import * as BlockId from "../../shapes/BlockId.ts";
import * as Hash from "../../../primitives/Hash.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as Receipt from "../../shapes/chain/Receipt.ts";
import type { Transport } from "../../../transport/service.ts";

const NullOr = Schema.NullOr;
const hashes = Schema.Literal(false);
const full = Schema.Literal(true);
// A boolean only known when the program runs: the call is typed by the last
// variant, and answered as one of the two before it.
const either = Schema.Boolean;

// The variants of a method take params of the same names: said once for them all.
const byHash = Method.make<[blockHash: _, full: _]>();
const byNumber = Method.make<[block: _, full: _]>();

/**
 * `method`, whose flag a call may leave out. It is sent all the same, since a node refuses a call
 * without it: the params of the method have it.
 */
const orHashes = <Called>(method: (...args: any) => unknown): Called =>
  Object.assign(
    (block: unknown, full = false, ...more: ReadonlyArray<unknown>) => method(block, full, ...more),
    method,
  ) as Called;

const blockByHash = Method.overload(
  byHash("eth_getBlockByHash", [Hash.schema, hashes], NullOr(Block.schema)),
  byHash("eth_getBlockByHash", [Hash.schema, full], NullOr(Block.fullSchema)),
  byHash("eth_getBlockByHash", [Hash.schema, either], NullOr(Block.anySchema)),
);

/** A block by hash, with the hashes of its transactions, or with them in full when `full` is `true`. */
export const getBlockByHash: {
  (blockHash: Hash.Hash, full?: false): Effect.Effect<Block.Block | null, Method.Error, Transport>;
  (blockHash: Hash.Hash, full: true): Effect.Effect<Block.Full | null, Method.Error, Transport>;
  (blockHash: Hash.Hash, full?: boolean): Effect.Effect<Block.Any | null, Method.Error, Transport>;
} & typeof blockByHash = orHashes(blockByHash);

const numberOrTag = BlockId.numberOrTagSchema;

const blockByNumber = Method.overload(
  byNumber("eth_getBlockByNumber", [numberOrTag, hashes], NullOr(Block.schema)),
  byNumber("eth_getBlockByNumber", [numberOrTag, full], NullOr(Block.fullSchema)),
  byNumber("eth_getBlockByNumber", [numberOrTag, either], NullOr(Block.anySchema)),
);

/**
 * A block by number or tag, with the hashes of its transactions, or with them in full when `full`
 * is `true`.
 */
export const getBlockByNumber: {
  (
    block: BlockId.NumberOrTag,
    full?: false,
  ): Effect.Effect<Block.Block | null, Method.Error, Transport>;
  (
    block: BlockId.NumberOrTag,
    full: true,
  ): Effect.Effect<Block.Full | null, Method.Error, Transport>;
  (
    block: BlockId.NumberOrTag,
    full?: boolean,
  ): Effect.Effect<Block.Any | null, Method.Error, Transport>;
} & typeof blockByNumber = orHashes(blockByNumber);

/** A block header by hash. */
export const getHeaderByHash = Method.make<[blockHash: _]>()(
  "eth_getHeaderByHash",
  [Hash.schema],
  NullOr(Block.headerSchema),
);

/** A block header by number or tag. */
export const getHeaderByNumber = Method.make<[block: _]>()(
  "eth_getHeaderByNumber",
  [numberOrTag],
  NullOr(Block.headerSchema),
);

/** How many transactions a block has, by block hash. */
export const getBlockTransactionCountByHash = Method.make<[blockHash: _]>()(
  "eth_getBlockTransactionCountByHash",
  [Hash.schema],
  NullOr(Quantity.numberSchema),
);

/** How many transactions a block has, by block number or tag. */
export const getBlockTransactionCountByNumber = Method.make<[block: _]>()(
  "eth_getBlockTransactionCountByNumber",
  [numberOrTag],
  NullOr(Quantity.numberSchema),
);

/** How many uncles a block has, by block hash. Always 0 since the merge. */
export const getUncleCountByBlockHash = Method.make<[blockHash: _]>()(
  "eth_getUncleCountByBlockHash",
  [Hash.schema],
  NullOr(Quantity.numberSchema),
);

/** How many uncles a block has, by block number or tag. Always 0 since the merge. */
export const getUncleCountByBlockNumber = Method.make<[block: _]>()(
  "eth_getUncleCountByBlockNumber",
  [numberOrTag],
  NullOr(Quantity.numberSchema),
);

/** An uncle of a block, by block hash and position. */
export const getUncleByBlockHashAndIndex = Method.make<[blockHash: _, index: _]>()(
  "eth_getUncleByBlockHashAndIndex",
  [Hash.schema, Quantity.numberSchema],
  NullOr(Block.schema),
);

/** An uncle of a block, by block number or tag and position. */
export const getUncleByBlockNumberAndIndex = Method.make<[block: _, index: _]>()(
  "eth_getUncleByBlockNumberAndIndex",
  [numberOrTag, Quantity.numberSchema],
  NullOr(Block.schema),
);

/** The receipts of every transaction in a block. */
export const getBlockReceipts = Method.make<[block: _]>()(
  "eth_getBlockReceipts",
  [BlockId.schema],
  NullOr(Schema.Array(Receipt.schema)),
);

/** What a block read and wrote, per account (EIP-7928). */
export const getBlockAccessList = Method.make<[block: _]>()(
  "eth_getBlockAccessList",
  [BlockId.schema],
  NullOr(BlockAccessList.schema),
);
