/**
 * User operations (ERC-4337), as a bundler takes them and gives them back.
 *
 * They have two forms on the wire (ERC-7769). Entry points from 0.7 take {@link schema}, where
 * the factory and the paymaster each have fields of their own. Entry point 0.6 takes
 * {@link v06Schema}, where each is one string of bytes. {@link anySchema} is either.
 */
import { Schema, SchemaTransformation, Struct } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { ifValid, nullish, optional } from "../../../internal/schema.ts";
import * as Authorization from "../chain/Authorization.ts";
import * as Log from "../chain/Log.ts";
import * as Receipt from "../chain/Receipt.ts";

// What the two forms have in common.
const shared = {
  sender: Address.wireSchema,
  nonce: Quantity.schema,
  callData: Hex.schema,
  callGasLimit: Quantity.schema,
  verificationGasLimit: Quantity.schema,
  preVerificationGas: Quantity.schema,
  maxFeePerGas: Quantity.schema,
  maxPriorityFeePerGas: Quantity.schema,
  signature: Hex.schema,
  eip7702Auth: nullish(Authorization.schema),
};

/**
 * The factory of an operation that delegates its sender (EIP-7702) rather than deploying it:
 * no address, but this flag.
 */
export const DELEGATED = "0x7702";

/** The same flag as the 20 bytes that stand where a factory does. */
export const DELEGATED_BYTES = `${DELEGATED}${"00".repeat(18)}` as const;

/**
 * A factory, or the flag. The flag is written as 20 bytes, which every bundler takes: Rundler
 * estimates nothing for the short one. Either is read.
 */
const Factory = Schema.String.pipe(
  Schema.decodeTo(
    Schema.Union([Address.wireSchema, Schema.Literal(DELEGATED)]),
    SchemaTransformation.transform<string, string>({
      decode: (value) => (value === DELEGATED_BYTES ? DELEGATED : value),
      encode: (value) => (value === DELEGATED ? DELEGATED_BYTES : value),
    }),
  ),
);

const fields = {
  ...shared,
  factory: nullish(Factory),
  factoryData: nullish(Hex.schema),
  paymaster: nullish(Address.wireSchema),
  paymasterVerificationGasLimit: nullish(Quantity.schema),
  paymasterPostOpGasLimit: nullish(Quantity.schema),
  paymasterData: nullish(Hex.schema),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: UserOperation;
}

/**
 * An operation for an entry point from 0.7.
 *
 * - `factory`, `factoryData`: what deploys the sender, in its first operation. The factory is
 *   `"0x7702"` when the sender is an EOA that `eip7702Auth` delegates.
 * - `paymaster` and its three fields: who pays, when it is not the sender.
 */
export const schema: schema = Schema.Struct(fields);
/** An operation for an entry point from 0.7. */
export interface UserOperation extends Schema.Struct.Type<typeof fields> {}

const v06Fields = {
  ...shared,
  initCode: Hex.schema,
  paymasterAndData: Hex.schema,
};
/** The type of {@link v06Schema}, under a name: what is built on it stays short. */
export interface v06Schema extends Schema.Struct<typeof v06Fields> {
  readonly Type: V06;
}

/**
 * An operation for entry point 0.6. `initCode` is the factory followed by its data, and
 * `paymasterAndData` the paymaster followed by its own: `"0x"` for none.
 */
export const v06Schema: v06Schema = Schema.Struct(v06Fields);
/** An operation for entry point 0.6. */
export interface V06 extends Schema.Struct.Type<typeof v06Fields> {}

/** An operation in either form. */
export const anySchema = Schema.Union([v06Schema, schema]);
/** An operation in either form. */
export type Any = typeof anySchema.Type;

/** An operation nobody has signed yet, in either form: what a paymaster is shown. */
export const unsignedSchema = Schema.Union([
  v06Schema.mapFields(Struct.omit(["signature"])),
  schema.mapFields(Struct.omit(["signature"])),
]);
/** An operation nobody has signed yet, in either form: what a paymaster is shown. */
export type Unsigned = typeof unsignedSchema.Type;

const gasFields = {
  preVerificationGas: Quantity.schema,
  verificationGasLimit: Quantity.schema,
  callGasLimit: Quantity.schema,
  paymasterVerificationGasLimit: nullish(Quantity.schema),
  paymasterPostOpGasLimit: nullish(Quantity.schema),
};
/** The type of {@link gasSchema}, under a name: what is built on it stays short. */
export interface gasSchema extends Schema.Struct<typeof gasFields> {
  readonly Type: Gas;
}

/**
 * The gas an operation needs. The two limits of a paymaster are there for an entry point from
 * 0.7, when the operation has a paymaster.
 */
export const gasSchema: gasSchema = Schema.Struct(gasFields);
/** The gas an operation needs. */
export interface Gas extends Schema.Struct.Type<typeof gasFields> {}

const feesFields = {
  maxFeePerGas: Quantity.schema,
  maxPriorityFeePerGas: Quantity.schema,
};
/** The type of {@link feesSchema}, under a name: what is built on it stays short. */
export interface feesSchema extends Schema.Struct<typeof feesFields> {
  readonly Type: Fees;
}

/** What an operation pays per gas. */
export const feesSchema: feesSchema = Schema.Struct(feesFields);
/** What an operation pays per gas. */
export interface Fees extends Schema.Struct.Type<typeof feesFields> {}

const foundFields = {
  userOperation: anySchema,
  entryPoint: Address.wireSchema,
  blockNumber: Schema.NullOr(Quantity.schema),
  blockHash: Schema.NullOr(Hash.schema),
  transactionHash: Schema.NullOr(Hash.schema),
};
/** The type of {@link foundSchema}, under a name: what is built on it stays short. */
export interface foundSchema extends Schema.Struct<typeof foundFields> {
  readonly Type: Found;
}

/** An operation a bundler knows, and where it is: its place is `null` while it is pending. */
export const foundSchema: foundSchema = Schema.Struct(foundFields);
/** An operation a bundler knows, and where it is: its place is `null` while it is pending. */
export interface Found extends Schema.Struct.Type<typeof foundFields> {}

const receiptFields = {
  userOpHash: Hash.schema,
  entryPoint: nullish(Address.wireSchema),
  sender: Address.wireSchema,
  nonce: Quantity.schema,
  paymaster: ifValid(Address.wireSchema),
  actualGasCost: Quantity.schema,
  actualGasUsed: Quantity.schema,
  success: Schema.Boolean,
  reason: optional(Schema.String),
  logs: Schema.Array(Log.schema),
  receipt: Receipt.schema,
};
/** The type of {@link receiptSchema}, under a name: what is built on it stays short. */
export interface receiptSchema extends Schema.Struct<typeof receiptFields> {
  readonly Type: OperationReceipt;
}

/**
 * What became of an operation.
 *
 * - `success`: whether its calls ran without a revert. `reason` is what they reverted with, as
 *   the bundler writes it: most write the revert data in hex, some a text.
 * - `actualGasCost`, `actualGasUsed`: what it paid, in wei, and the gas it paid for.
 * - `logs`: those of this operation alone.
 * - `receipt`: the receipt of the whole bundle, with the logs of the operations of others.
 *
 * `entryPoint` and `paymaster` are absent when the bundler leaves them out. When the sender
 * paid, some bundlers write the zero address as the paymaster, and others none.
 */
export const receiptSchema: receiptSchema = Schema.Struct(receiptFields);
/** What became of an operation. */
export interface OperationReceipt extends Schema.Struct.Type<typeof receiptFields> {}
