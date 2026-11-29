/** `eth_` methods that read blocks, their headers and their receipts. */
import { Schema } from "effect";
import * as Block from "../../shapes/chain/Block.ts";
import * as BlockAccessList from "../../shapes/chain/BlockAccessList.ts";
import * as BlockId from "../../shapes/BlockId.ts";
import * as Hash from "../../../primitives/Hash.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as Receipt from "../../shapes/chain/Receipt.ts";

const NullOr = Schema.NullOr;
const hashes = Schema.Literal(false);
const full = Schema.Literal(true);
// A boolean only known when the program runs: the call is typed by the last
// variant, and answered as one of the two before it.
const either = Schema.Boolean;

// The variants of a method take params of the same names: said once for them all.
const byHash = Method.make<[blockHash: _, full: _]>();
const byNumber = Method.make<[block: _, full: _]>();

/** A block by hash, with its transactions as hashes (`false`) or in full (`true`). */
export const getBlockByHash = Method.overload(
  byHash("eth_getBlockByHash", [Hash.schema, hashes], NullOr(Block.schema)),
  byHash("eth_getBlockByHash", [Hash.schema, full], NullOr(Block.fullSchema)),
  byHash("eth_getBlockByHash", [Hash.schema, either], NullOr(Block.anySchema)),
);

const numberOrTag = BlockId.numberOrTagSchema;

/** A block by number or tag, with its transactions as hashes (`false`) or in full (`true`). */
export const getBlockByNumber = Method.overload(
  byNumber("eth_getBlockByNumber", [numberOrTag, hashes], NullOr(Block.schema)),
  byNumber("eth_getBlockByNumber", [numberOrTag, full], NullOr(Block.fullSchema)),
  byNumber("eth_getBlockByNumber", [numberOrTag, either], NullOr(Block.anySchema)),
);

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
