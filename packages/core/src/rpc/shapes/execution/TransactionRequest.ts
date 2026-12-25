/**
 * A transaction as a caller describes it, for `eth_call`, `eth_estimateGas`,
 * `eth_sendTransaction` and the like. Every field is optional: the node or
 * wallet fills in what is missing.
 */
import { Schema } from "effect";
import * as AccessList from "../chain/AccessList.ts";
import * as Address from "../../../primitives/Address.ts";
import * as Authorization from "../chain/Authorization.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as Transaction from "../chain/Transaction.ts";
import { optional } from "../../../internal/schema.ts";

const fields = {
  type: optional(Transaction.anyTypeSchema),
  from: optional(Address.wireSchema),
  to: optional(Schema.NullOr(Address.wireSchema)),
  nonce: optional(Quantity.numberSchema),
  gas: optional(Quantity.schema),
  value: optional(Quantity.schema),
  // Nodes read `input` or `data`; wallets only know `data`.
  data: optional(Hex.schema),
  // `data` under the name a node returns it by, so that a transaction read
  // from a node can be handed back as a request with its calldata.
  input: optional(Hex.schema),
  gasPrice: optional(Quantity.schema),
  maxFeePerGas: optional(Quantity.schema),
  maxPriorityFeePerGas: optional(Quantity.schema),
  maxFeePerBlobGas: optional(Quantity.schema),
  chainId: optional(Quantity.numberSchema),
  accessList: optional(AccessList.schema),
  blobVersionedHashes: optional(Schema.Array(Hash.schema)),
  blobs: optional(Schema.Array(Hex.schema)),
  commitments: optional(Schema.Array(Hex.schema)),
  proofs: optional(Schema.Array(Hex.schema)),
  authorizationList: optional(Authorization.listSchema),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: TransactionRequest;
}

/** A transaction request. Leave `to` out to create a contract. */
export const schema: schema = Schema.Struct(fields);
/** A transaction request. */
export interface TransactionRequest extends Schema.Struct.Type<typeof fields> {}
