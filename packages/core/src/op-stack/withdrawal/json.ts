/** A withdrawal as JSON data, to go on from days later. */
import { Result, Schema } from "effect";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import { address, bytes } from "../../abi/types/hex.ts";
import { uint256 } from "../../abi/types/integers.ts";
import { Count, textOf } from "../../internal/json.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Quantity from "../../primitives/Quantity.ts";
import type { Withdrawal, schema as Stored } from "../Withdrawal.ts";

/** What the L2 hashes: the message alone, and none of where it was started. */
const MESSAGE = [uint256, address, address, uint256, uint256, bytes];

/** Whether the hash is the one of the message: one that was edited is no withdrawal of the L2. */
const isItsHash = ({ nonce, sender, target, value, gasLimit, data, hash }: Withdrawal): boolean =>
  Result.match(encodeParameters(MESSAGE, [nonce, sender, target, value, gasLimit, data]), {
    onFailure: () => false,
    onSuccess: (message) => Hash.keccak256(message) === hash,
  });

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
