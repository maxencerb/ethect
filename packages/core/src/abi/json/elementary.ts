/** The elementary types of Solidity, under the names an ABI writes them with. */
import type { Type } from "../Type.ts";
import { bool, string } from "../types/elementary.ts";
import * as FixedBytes from "../types/fixedBytes.ts";
import { address, bytes } from "../types/hex.ts";
import * as Integers from "../types/integers.ts";

/**
 * `address`, `bool`, `string`, `bytes`, every `bytesN`, every `uintN` and
 * `intN`, and `uint` and `int`, which Solidity reads as 256 bits.
 */
const types = {
  address,
  bool,
  string,
  bytes,
  ...FixedBytes,
  ...Integers,
  uint: Integers.uint256,
  int: Integers.int256,
};

/** What a value of each elementary type is in TypeScript. */
export type Elementary = {
  readonly [Name in keyof typeof types]: (typeof types)[Name] extends Type<infer T> ? T : never;
};

/** The elementary type of that name. None for a name that is not one: an array, a tuple, a struct. */
export const elementary = (name: string): Type<any, any> | undefined =>
  Object.hasOwn(types, name) ? types[name as keyof typeof types] : undefined;
