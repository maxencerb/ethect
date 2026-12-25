/** What a paymaster service gives an operation it pays for (ERC-7677). */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { nullish } from "../../../internal/schema.ts";

const fields = {
  paymaster: nullish(Address.wireSchema),
  paymasterData: nullish(Hex.schema),
  paymasterVerificationGasLimit: nullish(Quantity.schema),
  paymasterPostOpGasLimit: nullish(Quantity.schema),
  paymasterAndData: nullish(Hex.schema),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: PaymasterData;
}

/**
 * The fields of the operation that are the paymaster's. For an entry point from 0.7 they are
 * `paymaster` and `paymasterData`, with its two gas limits. For entry point 0.6 they are one
 * string of bytes, `paymasterAndData`.
 */
export const schema: schema = Schema.Struct(fields);
/** The fields of the operation that are the paymaster's. */
export interface PaymasterData extends Schema.Struct.Type<typeof fields> {}

const sponsorFields = {
  name: Schema.String,
  icon: nullish(Schema.String),
};
/** The type of {@link sponsorSchema}, under a name: what is built on it stays short. */
export interface sponsorSchema extends Schema.Struct<typeof sponsorFields> {
  readonly Type: Sponsor;
}

/** Who the service pays for, as it wants to be shown to a person. `icon` is a data URI. */
export const sponsorSchema: sponsorSchema = Schema.Struct(sponsorFields);
/** Who the service pays for, as it wants to be shown to a person. */
export interface Sponsor extends Schema.Struct.Type<typeof sponsorFields> {}

const stubFields = {
  ...schema.fields,
  sponsor: nullish(sponsorSchema),
  isFinal: nullish(Schema.Boolean),
};
/** The type of {@link stubSchema}, under a name: what is built on it stays short. */
export interface stubSchema extends Schema.Struct<typeof stubFields> {
  readonly Type: Stub;
}

/**
 * The fields to estimate the gas with, before the service signs. They are of the length of the
 * real ones. With `isFinal`, they are the real ones, and the service is not asked again.
 */
export const stubSchema: stubSchema = Schema.Struct(stubFields);
/** The fields to estimate the gas with, before the service signs. */
export interface Stub extends Schema.Struct.Type<typeof stubFields> {}
