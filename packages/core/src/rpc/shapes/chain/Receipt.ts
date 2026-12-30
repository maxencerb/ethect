/** Transaction receipts: what executing a transaction did. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { named, nullish } from "../../../internal/schema.ts";
import * as Log from "./Log.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as Transaction from "./Transaction.ts";

/** Whether the transaction's execution succeeded or reverted. */
export const statusSchema = named({ "0x1": "success", "0x0": "reverted" });
/** Whether the transaction's execution succeeded or reverted. */
export type Status = typeof statusSchema.Type;

const fields = {
  type: nullish(Transaction.anyTypeSchema),
  status: nullish(statusSchema),
  root: nullish(Hash.schema),
  transactionHash: Hash.schema,
  transactionIndex: Quantity.numberSchema,
  blockHash: Hash.schema,
  blockNumber: Quantity.schema,
  blockTimestamp: nullish(Quantity.schema),
  from: Address.wireSchema,
  to: Schema.NullOr(Address.wireSchema),
  contractAddress: nullish(Address.wireSchema),
  cumulativeGasUsed: Quantity.schema,
  gasUsed: Quantity.schema,
  effectiveGasPrice: nullish(Quantity.schema),
  blobGasUsed: nullish(Quantity.schema),
  blobGasPrice: nullish(Quantity.schema),
  logs: Schema.Array(Log.schema),
  logsBloom: Hex.schema,
  l1Fee: nullish(Quantity.schema),
  operatorFeeScalar: nullish(Quantity.schema),
  operatorFeeConstant: nullish(Quantity.schema),
  daFootprintGasScalar: nullish(Quantity.schema),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Receipt;
}

/**
 * A receipt. `status` is absent before Byzantium, where `root` is the state
 * root instead; `contractAddress` is set when the transaction created a
 * contract. `blockTimestamp` is there where the node sends it. `effectiveGasPrice`
 * is absent from nodes that predate London, and from zkSync when it has none to
 * report. The last four are of the OP Stack: what publishing the transaction on the
 * L1 cost, and what the operator's fee is made of.
 */
export const schema: schema = Schema.Struct(fields);
/** The receipt of a transaction, decoded: what executing it did. */
export interface Receipt extends Schema.Struct.Type<typeof fields> {}
