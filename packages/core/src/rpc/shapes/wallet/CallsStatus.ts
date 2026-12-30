/**
 * The status of an EIP-5792 call batch, as `wallet_getCallsStatus` returns it.
 *
 * Wallets do not all answer as EIP-5792 writes it. What they mean is read
 * whenever it is unambiguous, and encoding writes what EIP-5792 writes:
 *
 * | The wallet sends                              | Read as                            |
 * | --------------------------------------------- | ---------------------------------- |
 * | a status `"PENDING"`, `"CONFIRMED"` (v1)      | 100, 200, as viem reads them       |
 * | a receipt `blockNumber`, `gasUsed` as numbers | the same quantities                |
 * | no `receipts`                                 | no receipt                         |
 * | an `id` that is no string, no `chainId`       | left out: the handle knows both    |
 * | what else is in another shape, but a receipt  | left out                           |
 * | a key set to `undefined`                      | an absent key                      |
 *
 * Still refused: no `status`, or a receipt that lacks one of its fields.
 */
import { Schema, SchemaGetter } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Log from "../chain/Log.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as TransactionReceipt from "../chain/Receipt.ts";
import { attached } from "../../../internal/attached.ts";
import { bigCount, emptyIfAbsent, ifValid } from "../../../internal/schema.ts";

const receiptFields = {
  logs: Schema.Array(
    Log.schema.mapFields(({ address, data, topics }) => ({ address, data, topics })),
  ),
  status: TransactionReceipt.statusSchema,
  blockHash: Hash.schema,
  // Ambire writes a block number as a JSON number
  blockNumber: bigCount,
  gasUsed: bigCount,
  transactionHash: Hash.schema,
};
/** The type of {@link receiptSchema}, under a name: what is built on it stays short. */
export interface receiptSchema extends Schema.Struct<typeof receiptFields> {
  readonly Type: Receipt;
}

/**
 * The receipt of a transaction that carried calls of the batch: a subset of a
 * transaction receipt, with only the logs of the batch's own calls.
 */
export const receiptSchema: receiptSchema = Schema.Struct(receiptFields);
/**
 * The receipt of a transaction that carried calls of the batch: a subset of a transaction receipt,
 * with only the logs of the batch's own calls.
 */
export interface Receipt extends Schema.Struct.Type<typeof receiptFields> {}

// EIP-5792 v1 said where a batch stands in words. They read as the codes that replaced them.
const named = { PENDING: 100, CONFIRMED: 200 } as const;

const statusSchema = Schema.Union([Schema.Number, Schema.Literals(["PENDING", "CONFIRMED"])]).pipe(
  Schema.decodeTo(Schema.Number, {
    decode: SchemaGetter.transform((status) =>
      typeof status === "number" ? status : named[status],
    ),
    encode: SchemaGetter.passthroughSubtype(),
  }),
);

const fields = {
  version: ifValid(Schema.String),
  // Ambire's is an object
  id: ifValid(Schema.String),
  chainId: ifValid(Quantity.numberSchema),
  status: statusSchema,
  atomic: ifValid(Schema.Boolean),
  receipts: emptyIfAbsent(receiptSchema),
  capabilities: attached,
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: CallsStatus;
}

/**
 * Where a batch stands.
 *
 * - `status`: 100 pending, 200 confirmed, 400 failed off chain, 500 reverted,
 *   600 partly reverted. A more specific code stays in the hundred of its kind.
 * - `atomic`: whether the wallet ran the calls atomically. If so they may all
 *   be in one receipt.
 * - `receipts`: in the order the transactions were included. Empty while the
 *   batch is pending, and when the wallet sends none.
 * - `version`: the version of the EIP the wallet answers in.
 * - `id`, `chainId`: the batch and its chain, which whoever asked knows. They
 *   are there when the wallet sends them as EIP-5792 does.
 *
 * What a wallet leaves out, or sends in another shape, is an absent key: it
 * still says where its batch stands.
 */
export const schema: schema = Schema.Struct(fields);
/** Where a batch stands. */
export interface CallsStatus extends Schema.Struct.Type<typeof fields> {}
