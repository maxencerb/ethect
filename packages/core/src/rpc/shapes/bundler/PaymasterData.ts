/** What a paymaster service gives an operation it pays for (ERC-7677). */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { nullish } from "../../../internal/schema.ts";

/**
 * The fields of the operation that are the paymaster's. For an entry point from 0.7 they are
 * `paymaster` and `paymasterData`, with its two gas limits. For entry point 0.6 they are one
 * string of bytes, `paymasterAndData`.
 */
export const schema = Schema.Struct({
  paymaster: nullish(Address.wireSchema),
  paymasterData: nullish(Hex.schema),
  paymasterVerificationGasLimit: nullish(Quantity.schema),
  paymasterPostOpGasLimit: nullish(Quantity.schema),
  paymasterAndData: nullish(Hex.schema),
});
export type PaymasterData = typeof schema.Type;

/** Who the service pays for, as it wants to be shown to a person. `icon` is a data URI. */
export const sponsorSchema = Schema.Struct({
  name: Schema.String,
  icon: nullish(Schema.String),
});
export type Sponsor = typeof sponsorSchema.Type;

/**
 * The fields to estimate the gas with, before the service signs. They are of the length of the
 * real ones. With `isFinal`, they are the real ones, and the service is not asked again.
 */
export const stubSchema = Schema.Struct({
  ...schema.fields,
  sponsor: nullish(sponsorSchema),
  isFinal: nullish(Schema.Boolean),
});
export type Stub = typeof stubSchema.Type;
