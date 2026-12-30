/**
 * Blocks and their headers. A block carries its transactions as hashes
 * ({@link schema}) or in full ({@link fullSchema}), as the caller asked.
 */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { emptyIfAbsent, nullish } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as Transaction from "./Transaction.ts";
import * as Withdrawal from "./Withdrawal.ts";

export { BlockInvalid as Invalid } from "./block/errors.ts";
export { type Verified, verify } from "./block/verify.ts";

// A pending block has no `hash`, `nonce` or `miner` yet (geth sends `null`),
// and by older accounts no `number` or `logsBloom` either. Each fork since
// London added fields that earlier blocks do not have.
const header = {
  hash: Schema.NullOr(Hash.schema),
  parentHash: Hash.schema,
  // absent from the blocks of Celo before it was a rollup, whose consensus has no uncles
  sha3Uncles: nullish(Hash.schema),
  miner: Schema.NullOr(Address.wireSchema),
  stateRoot: Hash.schema,
  transactionsRoot: Hash.schema,
  receiptsRoot: Hash.schema,
  logsBloom: Schema.NullOr(Hex.schema),
  difficulty: nullish(Quantity.schema),
  number: Schema.NullOr(Quantity.schema),
  gasLimit: Quantity.schema,
  gasUsed: Quantity.schema,
  timestamp: Quantity.schema,
  extraData: Hex.schema,
  mixHash: nullish(Hash.schema),
  nonce: nullish(Hex.schema),
  totalDifficulty: nullish(Quantity.schema),
  baseFeePerGas: nullish(Quantity.schema),
  withdrawalsRoot: nullish(Hash.schema),
  blobGasUsed: nullish(Quantity.schema),
  excessBlobGas: nullish(Quantity.schema),
  parentBeaconBlockRoot: nullish(Hash.schema),
  requestsHash: nullish(Hash.schema),
  blockAccessListHash: nullish(Hash.schema),
  slotNumber: nullish(Quantity.schema),
  // The size of the whole block, which clients built on an older geth (BSC) give with a header.
  size: nullish(Quantity.schema),
};

/** A block header, as `newHeads` pushes it and `eth_getHeaderByNumber` returns it. */
export const headerSchema = Schema.Struct(header);
/** A block header, as `newHeads` pushes it and `eth_getHeaderByNumber` returns it. */
export interface Header extends Schema.Schema.Type<typeof headerSchema> {}

const body = {
  size: Quantity.schema,
  uncles: emptyIfAbsent(Hash.schema),
  withdrawals: nullish(Schema.Array(Withdrawal.schema)),
};

const fields = {
  ...header,
  ...body,
  transactions: Schema.Array(Hash.schema),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Block;
}

/** A block with the hashes of its transactions. */
export const schema: schema = Schema.Struct(fields);
/** A block with the hashes of its transactions. */
export interface Block extends Schema.Struct.Type<typeof fields> {}

const fullFields = {
  ...header,
  ...body,
  transactions: Schema.Array(Transaction.schema),
};
/** The type of {@link fullSchema}, under a name: what is built on it stays short. */
export interface fullSchema extends Schema.Struct<typeof fullFields> {
  readonly Type: Full;
}

/** A block with its transactions in full. */
export const fullSchema: fullSchema = Schema.Struct(fullFields);
/** A block with its transactions in full. */
export interface Full extends Schema.Struct.Type<typeof fullFields> {}

/** A block with its transactions either way, for a caller who learns which as the program runs. */
export const anySchema = Schema.Union([schema, fullSchema]);
/** A block with its transactions either way. */
export type Any = Block | Full;
