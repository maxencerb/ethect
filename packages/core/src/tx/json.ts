/**
 * What a signer answered, as text: for local storage, a cookie, a row of a database.
 *
 * ```text
 * {"_tag":"Transactions","hashes":["0x…"],"nonces":[7],"from":"0x…","chainId":1,
 *  "fields":[{"nonce":7,"gas":"0x5208","maxFeePerGas":"0x4a817c800","maxPriorityFeePerGas":"0x3b9aca00"}]}
 * {"_tag":"Handle","kind":"eip5792","id":"0x…","from":"0x…","chainId":1}
 * ```
 *
 * It is the pending as it is, each `bigint` written as the hex quantity a node writes
 * (`JSON.stringify` alone throws on one), and each address in its EIP-55 form, as every
 * address is written. Reading takes an address in any case: what was stored lowercase
 * before still reads.
 */
import { type Option, Schema } from "effect";
import { optional } from "../internal/schema.ts";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as AccessList from "../rpc/shapes/chain/AccessList.ts";
import type { Fields as TxFields, Pending } from "./Tx.ts";

/** A count that JSON holds as a number: a nonce, a chain id. */
const Count = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
);

/** What one transaction went out with. What its signer did not say is absent. */
const Fields = Schema.Struct({
  nonce: optional(Count),
  gas: optional(Quantity.schema),
  maxFeePerGas: optional(Quantity.schema),
  maxPriorityFeePerGas: optional(Quantity.schema),
  gasPrice: optional(Quantity.schema),
  accessList: optional(AccessList.schema),
  type: optional(Schema.String),
});

const Stored = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("Transactions"),
    hashes: Schema.Array(Hash.schema),
    nonces: optional(Schema.Array(Count)),
    fields: optional(Schema.Array(Fields)),
    from: Address.wireSchema,
    chainId: Count,
  }),
  Schema.Struct({
    _tag: Schema.Literal("Handle"),
    kind: Schema.String,
    id: Schema.String,
    from: Address.wireSchema,
    chainId: Count,
  }),
]);

const read = Schema.decodeUnknownOption(Schema.fromJsonString(Stored));

/** The fields of a transaction, with the addresses of their access list in EIP-55. */
const checksummed = (fields: TxFields) =>
  fields.accessList === undefined
    ? fields
    : {
        ...fields,
        accessList: fields.accessList.map((entry) => ({
          ...entry,
          address: Address.checksum(entry.address),
        })),
      };

/**
 * A pending as text. It cannot fail: a pending is plain data, the fees a
 * signer said, which are `bigint`s, are written as hex quantities, and the
 * addresses in their EIP-55 form.
 */
export const toJson = (pending: Pending): string =>
  JSON.stringify(
    {
      ...pending,
      from: Address.checksum(pending.from),
      ...(pending._tag === "Transactions" && pending.fields !== undefined
        ? { fields: pending.fields.map(checksummed) }
        : {}),
    },
    (_key, value: unknown) => (typeof value === "bigint" ? `0x${value.toString(16)}` : value),
  );

/**
 * The pending a text holds. It never fails: nothing stored, and what is no
 * pending, are none. It reads what {@link toJson} wrote, what it wrote before
 * addresses were checksummed, and what `JSON.stringify` wrote of a pending
 * before one held its fees. Its addresses are lowercase, read in any case.
 */
export const fromJson = (text: string | null | undefined): Option.Option<Pending> => read(text);
