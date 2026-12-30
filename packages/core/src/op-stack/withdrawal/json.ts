/** A withdrawal as JSON data, to go on from days later. */
import { Schema } from "effect";
import { Count, textOf } from "../../internal/json.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Quantity from "../../primitives/Quantity.ts";
import type { Withdrawal, schema as Stored } from "../Withdrawal.ts";
import { isItsHash } from "./hashed.ts";

const checked: Schema.Codec<Withdrawal, Stored.Encoded> = Schema.Struct({
  chainId: Count,
  sourceId: Count,
  portal: Address.wireSchema,
  transactionHash: Hash.schema,
  blockNumber: Quantity.schema,
  timestamp: Quantity.schema,
  nonce: Quantity.schema,
  sender: Address.wireSchema,
  target: Address.wireSchema,
  value: Quantity.schema,
  gasLimit: Quantity.schema,
  data: Hex.schema,
  hash: Hash.schema,
}).check(
  Schema.makeFilter(isItsHash, { message: "Expected the hash of the message it is given with" }),
);

export const schema = checked as Stored;

export const text = textOf(checked);
