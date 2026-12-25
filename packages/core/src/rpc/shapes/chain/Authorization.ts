/** EIP-7702 authorizations: an account's signed permission to run a contract's code as its own. */
import { Schema, SchemaTransformation } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

/** Without the zeros in front, and one zero for zero. */
const shortest = (hex: string) => hex.toLowerCase().replace(/^0x0+(?=.)/, "0x");

/**
 * An `r` or an `s`. It is a number, and a node refuses one that starts with a zero. Many
 * libraries write it on 32 bytes: it is taken so, and sent without them.
 */
const scalar: Hex.schema = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String.pipe(
      Schema.refine((value): value is Hex.Hex => Hex.isHex(value), {
        expected: "a hex string",
        // what the schema generates is the shortest, as what it decodes is
        arbitraryConstraint: {
          patterns: [{ source: "^0x(0|[1-9a-f][0-9a-f]{0,63})$", flags: "" }],
        },
      }),
    ),
    SchemaTransformation.transform({ decode: shortest, encode: shortest }),
  ),
);

const fields = {
  chainId: Quantity.schema,
  nonce: Quantity.schema,
  address: Address.wireSchema,
  yParity: Quantity.numberSchema,
  r: scalar,
  s: scalar,
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Authorization;
}

/**
 * A signed authorization. A `chainId` of 0 is valid on every chain.
 *
 * It is what an account claims, and no rule of the protocol bounds it: a chain mines a
 * transaction with an authorization for chain 2^255, and passes over it. So the chain id is a
 * `bigint`, of up to 32 bytes, and the nonce one of up to 8.
 */
export const schema: schema = Schema.Struct(fields);
/** A signed authorization. */
export type Authorization = Schema.Struct.Type<typeof fields>;

/** The authorizations of a transaction. */
export const listSchema = Schema.Array(schema);
/** The authorizations of a transaction. */
export type List = typeof listSchema.Type;
