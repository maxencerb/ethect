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
 * | a key set to `undefined`                      | an absent key                      |
 *
 * Still refused: no `status`, or a receipt without a 32-byte `transactionHash`.
 * Its hashes are what a wait reads.
 */
import { Effect, Schema, SchemaGetter } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Log from "../chain/Log.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as TransactionReceipt from "../chain/Receipt.ts";
import * as WalletCapabilities from "./WalletCapabilities.ts";
import { bigintFromNumber, emptyIfAbsent, optional } from "../../../internal/schema.ts";

// A number of a receipt: in hex, as EIP-5792 writes it, or a JSON number, as Ambire writes a
// block number. Encoded in hex.
const quantity = Schema.Union([Quantity.schema, bigintFromNumber]);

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
  blockNumber: quantity,
  gasUsed: quantity,
  transactionHash: Hash.schema,
});
export type Receipt = typeof receiptSchema.Type;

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

// What the handle already knows: nothing reads it. It is kept when it is in the shape EIP-5792
// gives it, and left out otherwise, never refused. Ambire's `id` is an object.
const unread = <S extends Schema.Top>(schema: S) =>
  Schema.optionalKey(schema.pipe(Schema.catchDecoding(() => Effect.succeedNone)));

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
 * `version` and `atomic` are read when the wallet sends them. One that leaves
 * them out still says where its batch stands.
 */
export const schema = Schema.Struct({
  version: optional(Schema.String),
  id: unread(Schema.String),
  chainId: unread(Quantity.numberSchema),
  status: statusSchema,
  atomic: optional(Schema.Boolean),
  receipts: emptyIfAbsent(receiptSchema),
  capabilities: optional(WalletCapabilities.schema),
});
export type CallsStatus = typeof schema.Type;
