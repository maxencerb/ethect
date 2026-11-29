/** Header fields a call pretends its block has. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as Withdrawal from "../chain/Withdrawal.ts";
import { optional } from "../../../internal/schema.ts";

/** The block fields to replace. */
export const schema = Schema.Struct({
  number: optional(Quantity.schema),
  time: optional(Quantity.schema),
  gasLimit: optional(Quantity.schema),
  feeRecipient: optional(Address.wireSchema),
  prevRandao: optional(Hash.schema),
  baseFeePerGas: optional(Quantity.schema),
  blobBaseFee: optional(Quantity.schema),
  withdrawals: optional(Schema.Array(Withdrawal.schema)),
});
export type BlockOverride = typeof schema.Type;
