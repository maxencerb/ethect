/** The names a node knows definitions by: a signature, and what is hashed from it. */
import { signatureOf as listOf } from "../../abi/codec/parameters.ts";
import type { Type } from "../../abi/Type.ts";
import * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";

/** `transfer(address,uint256)`: a name, and the types it takes. */
export const signatureOf = (name: string, types: ReadonlyArray<Type<any, any>>): string =>
  `${name}${listOf(types)}`;

/** The hash of a signature: the first topic of an event. */
export const hashOf = (signature: string): Hash.Hash => Hash.keccak256Utf8(signature);

/** The first four bytes of that hash: what a function or an error is called by. */
export const selectorOf = (signature: string): Hex.Hex => hashOf(signature).slice(0, 10) as Hex.Hex;
