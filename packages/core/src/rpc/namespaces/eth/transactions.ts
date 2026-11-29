/** `eth_` methods that read transactions and their receipts. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as BlockId from "../../shapes/BlockId.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as Receipt from "../../shapes/chain/Receipt.ts";
import * as Transaction from "../../shapes/chain/Transaction.ts";

const NullOr = Schema.NullOr;

/** A transaction by hash, pending or mined. */
export const getTransactionByHash = Method.make<[hash: _]>()(
  "eth_getTransactionByHash",
  [Hash.schema],
  NullOr(Transaction.schema),
);

/** A transaction by its position in a block, by block hash. */
export const getTransactionByBlockHashAndIndex = Method.make<[blockHash: _, index: _]>()(
  "eth_getTransactionByBlockHashAndIndex",
  [Hash.schema, Quantity.numberSchema],
  NullOr(Transaction.schema),
);

/** A transaction by its position in a block, by block number or tag. */
export const getTransactionByBlockNumberAndIndex = Method.make<[block: _, index: _]>()(
  "eth_getTransactionByBlockNumberAndIndex",
  [BlockId.numberOrTagSchema, Quantity.numberSchema],
  NullOr(Transaction.schema),
);

/** The transaction an account sent with a given nonce. Not served by every client. */
export const getTransactionBySenderAndNonce = Method.make<[sender: _, nonce: _]>()(
  "eth_getTransactionBySenderAndNonce",
  [Address.wireSchema, Quantity.numberSchema],
  NullOr(Transaction.schema),
);

/** The receipt of a mined transaction. */
export const getTransactionReceipt = Method.make<[hash: _]>()(
  "eth_getTransactionReceipt",
  [Hash.schema],
  NullOr(Receipt.schema),
);

/** A transaction in its signed, encoded form, by hash. */
export const getRawTransactionByHash = Method.make<[hash: _]>()(
  "eth_getRawTransactionByHash",
  [Hash.schema],
  NullOr(Hex.schema),
);

/** A transaction in its signed, encoded form, by its position in a block, by block hash. */
export const getRawTransactionByBlockHashAndIndex = Method.make<[blockHash: _, index: _]>()(
  "eth_getRawTransactionByBlockHashAndIndex",
  [Hash.schema, Quantity.numberSchema],
  NullOr(Hex.schema),
);

/** A transaction in its signed, encoded form, by its position in a block, by block number or tag. */
export const getRawTransactionByBlockNumberAndIndex = Method.make<[block: _, index: _]>()(
  "eth_getRawTransactionByBlockNumberAndIndex",
  [BlockId.numberOrTagSchema, Quantity.numberSchema],
  NullOr(Hex.schema),
);

/** The transactions in the node's pending pool. Not served by every client. */
export const pendingTransactions = Method.make()(
  "eth_pendingTransactions",
  [],
  Schema.Array(Transaction.schema),
);
