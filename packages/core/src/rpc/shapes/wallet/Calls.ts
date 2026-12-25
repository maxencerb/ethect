/** EIP-5792 call batches: what `wallet_sendCalls` takes and answers. */
import { Schema, SchemaGetter } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as WalletCapabilities from "./WalletCapabilities.ts";
import { attached } from "../../../internal/attached.ts";
import { optional } from "../../../internal/schema.ts";

const callFields = {
  to: optional(Address.wireSchema),
  data: optional(Hex.schema),
  value: optional(Quantity.schema),
  capabilities: optional(WalletCapabilities.requestSchema),
};
/** The type of {@link callSchema}, under a name: what is built on it stays short. */
export interface callSchema extends Schema.Struct<typeof callFields> {
  readonly Type: Call;
}

/** One call of a batch. */
export const callSchema: callSchema = Schema.Struct(callFields);
/** One call of a batch. */
export interface Call extends Schema.Struct.Type<typeof callFields> {}

const fields = {
  version: Schema.Literal("2.0.0"),
  id: optional(Schema.String),
  from: optional(Address.wireSchema),
  chainId: Quantity.numberSchema,
  atomicRequired: Schema.Boolean,
  calls: Schema.Array(callSchema),
  capabilities: optional(WalletCapabilities.requestSchema),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Calls;
}

/**
 * A batch of calls for a wallet to send in order, on one chain.
 *
 * - `atomicRequired`: whether the wallet must run all of them or none, with
 *   nothing in between. A wallet that cannot rejects the batch.
 * - `from`: the sending account. Left out, the wallet lets the user choose.
 * - `id`: an id of the app's choosing, unique per sender. Left out, the wallet
 *   makes one.
 * - `version`: the version of the EIP this shape is the one of. A wallet's
 *   answers name their own, whatever it is.
 */
export const schema: schema = Schema.Struct(fields);
/** A batch of calls for a wallet to send in order, on one chain. */
export interface Calls extends Schema.Struct.Type<typeof fields> {}

const Result = Schema.Struct({
  id: Schema.String,
  capabilities: attached,
});

/**
 * What `wallet_sendCalls` answers: the id to ask for the batch's status with.
 * A wallet from before version 2.0.0 answers the id alone, read as `{ id }`.
 * What cannot be read beside the id is left out: the wallet has the batch.
 */
export const resultSchema = Schema.Union([
  Result,
  Schema.String.pipe(
    Schema.decodeTo(Result, {
      decode: SchemaGetter.transform((id) => ({ id })),
      encode: SchemaGetter.transform(({ id }) => id),
    }),
  ),
]);
/** What `wallet_sendCalls` answers: the id to ask for the batch's status with. */
export type Result = typeof resultSchema.Type;
