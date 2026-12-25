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

/** The proof of one storage slot. */
export const storageSchema = Schema.Struct({
  key: Hex.schema,
  value: Quantity.schema,
  proof: Nodes,
});
export type Storage = typeof storageSchema.Type;

/**
 * The proof of an account, with one storage proof per requested slot. Scroll
 * has no `codeHash`: it names the two hashes of its own.
 */
export const schema = Schema.Struct({
  address: Address.wireSchema,
  balance: Quantity.schema,
  nonce: Quantity.numberSchema,
  codeHash: nullish(Hash.schema),
  storageHash: Hash.schema,
  accountProof: Nodes,
  storageProof: Schema.Array(storageSchema),
});
export type Proof = typeof schema.Type;
