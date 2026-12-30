import type * as Hash from "../primitives/Hash.ts";

/**
 * Whether what a node answered is of the transaction it was asked for, by the hash that the answer
 * says. A node, or a cache in front of it, may answer with another one: that says nothing of this
 * one. A hash that a person gave may be in capitals.
 */
export const isOf = (hash: Hash.Hash, said: Hash.Hash): boolean => said === hash.toLowerCase();
