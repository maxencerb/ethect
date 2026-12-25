/** The names a node knows definitions by: a signature, and what is hashed from it. */
import { signatureOf as listOf } from "../../abi/codec/parameters.ts";
import type { Type } from "../../abi/Type.ts";
import * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";

/** `transfer(address,uint256)`: a name, and the types it takes. */
export const signatureOf = (name: string, types: ReadonlyArray<Type<any, any>>): string =>
  `${name}${listOf(types)}`;

/** The hash of a signature: the first topic of an event. */
const hashOf = (signature: string): Hash.Hash => Hash.keccak256Utf8(signature);

/** The first four bytes of that hash: what a function or an error is called by. */
export const selectorOf = (signature: string): Hex.Hex => hashOf(signature).slice(0, 10) as Hex.Hex;

/**
 * What a node knows a definition by. Its hash is taken the first time it is asked for, and kept: a
 * program that loads a hundred definitions and calls three of them hashes three signatures. The
 * copies of a function, those with the errors of a contract or with rules, share the one it has.
 */
export class Signature {
  /** `transfer(address,uint256)` */
  readonly text: string;
  #topic: Hash.Hash | undefined;
  #selector: Hex.Hex | undefined;

  constructor(name: string, types: ReadonlyArray<Type<any, any>>) {
    this.text = signatureOf(name, types);
  }

  /** The hash: the first topic of the logs of an event. */
  get topic(): Hash.Hash {
    return (this.#topic ??= hashOf(this.text));
  }

  /** The first four bytes of the hash: what a function is called by, and an error starts with. */
  get selector(): Hex.Hex {
    return (this.#selector ??= selectorOf(this.text));
  }
}
