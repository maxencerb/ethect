/** Merkle proofs of an account and its storage, as `eth_getProof` returns them (EIP-1186). */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { emptyIfAbsent, nullish } from "../../../internal/schema.ts";
import { ProofInvalid } from "./proof/errors.ts";

export { ProofInvalid as Invalid };
export { verify } from "./proof/verify.ts";

// A node writes `null` for a proof it has none of, as for a slot of an account with no storage.
const Nodes = emptyIfAbsent(Hex.schema);

const storageFields = {
  key: Hex.schema,
  value: Quantity.schema,
  proof: Nodes,
};
/** The type of {@link storageSchema}, under a name: what is built on it stays short. */
export interface storageSchema extends Schema.Struct<typeof storageFields> {
  readonly Type: Storage;
}

/** The proof of one storage slot. */
export const storageSchema: storageSchema = Schema.Struct(storageFields);
/** The proof of one storage slot. */
export interface Storage extends Schema.Struct.Type<typeof storageFields> {}

const fields = {
  address: Address.wireSchema,
  balance: Quantity.schema,
  nonce: Quantity.numberSchema,
  codeHash: nullish(Hash.schema),
  storageHash: Hash.schema,
  accountProof: Nodes,
  storageProof: Schema.Array(storageSchema),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Proof;
}

/**
 * The proof of an account, with one storage proof per requested slot. Scroll
 * has no `codeHash`: it names the two hashes of its own.
 */
export const schema: schema = Schema.Struct(fields);
/** The proof of an account, with one storage proof per requested slot. */
export interface Proof extends Schema.Struct.Type<typeof fields> {}
