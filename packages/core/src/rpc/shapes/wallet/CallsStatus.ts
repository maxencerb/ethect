/** The status of an EIP-5792 call batch, as `wallet_getCallsStatus` returns it. */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Log from "../chain/Log.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as TransactionReceipt from "../chain/Receipt.ts";
import * as WalletCapabilities from "./WalletCapabilities.ts";
import { optional } from "../../../internal/schema.ts";

/**
 * The receipt of a transaction that carried calls of the batch: a subset of a
 * transaction receipt, with only the logs of the batch's own calls.
 */
export const receiptSchema = Schema.Struct({
  logs: Schema.Array(
    Log.schema.mapFields(({ address, data, topics }) => ({ address, data, topics })),
  ),
  status: TransactionReceipt.statusSchema,
  blockHash: Hash.schema,
  blockNumber: Quantity.schema,
  gasUsed: Quantity.schema,
  transactionHash: Hash.schema,
});
export type Receipt = typeof receiptSchema.Type;

/**
 * Where a batch stands.
 *
 * - `status`: 100 pending, 200 confirmed, 400 failed off chain, 500 reverted,
 *   600 partly reverted. A more specific code stays in the hundred of its kind.
 * - `atomic`: whether the wallet ran the calls atomically. If so they may all
 *   be in one receipt.
 * - `receipts`: in the order the transactions were included.
 * - `version`: the version of the EIP the wallet answers in.
 *
 * `version` and `atomic` are read when the wallet sends them. One that leaves
 * them out still says where its batch stands.
 */
export const schema = Schema.Struct({
  version: optional(Schema.String),
  id: Schema.String,
  chainId: Quantity.numberSchema,
  status: Schema.Number,
  atomic: optional(Schema.Boolean),
  receipts: optional(Schema.Array(receiptSchema)),
  capabilities: optional(WalletCapabilities.schema),
});
export type CallsStatus = typeof schema.Type;
