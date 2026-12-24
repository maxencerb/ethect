import * as Bytes from "../../crypto/bytes.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";

/** Where a factory puts what it deploys with CREATE2 (EIP-1014): the last 20 bytes of a hash. */
export const create2 = (
  factory: Address.Address,
  salt: Hash.Hash,
  initCode: Hex.Hex,
): Address.Address => {
  const codeHash = Hash.keccak256(Bytes.fromDigits(initCode, 2));
  const hash = Hash.keccak256(
    Bytes.fromDigits(`ff${factory.slice(2)}${salt.slice(2)}${codeHash.slice(2)}`),
  );
  return `0x${hash.slice(-40)}` as Address.Address;
};
