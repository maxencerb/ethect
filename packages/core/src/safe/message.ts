/**
 * A message as the owners of a Safe sign it. No owner signs its digest as it is: the Safe wraps it
 * in typed data of its own, with its address and its chain, so that what is signed for one Safe
 * is worth nothing for another.
 *
 * ```text
 * EIP712Domain(uint256 chainId, address verifyingContract)   the Safe. No chain before 1.3.0
 * SafeMessage(bytes message)                                 message: the 32 bytes of the digest
 * ```
 *
 * `TypedData.digest` gives the hash alone. A contract that owns the Safe is shown the bytes under
 * it, so they are made here, and hashed.
 */
import * as Bytes from "../crypto/bytes.ts";
import * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Safe from "./Safe.ts";

/** Hashes values of up to 32 bytes, each as a word: a type's hash, then its fields. */
const hashed = (type: string, ...fields: ReadonlyArray<string>): string =>
  Hash.keccak256(
    Bytes.fromDigits(
      [Hash.keccak256Utf8(type), ...fields].map((word) => word.slice(2).padStart(64, "0")).join(""),
    ),
  );

type Of = Pick<Safe.Info, "address" | "chainId" | "version">;

/** The bytes whose hash is that of a message: what a contract that owns the Safe is shown. */
export const bytesOf = ({ address, chainId, version = "" }: Of, digest: Hash.Hash): Hex.Hex => {
  const domain = /^(0\.|1\.[0-2]\.)/.test(version)
    ? hashed("EIP712Domain(address verifyingContract)", address)
    : hashed(
        "EIP712Domain(uint256 chainId,address verifyingContract)",
        `0x${chainId.toString(16)}`,
        address,
      );
  const message = hashed("SafeMessage(bytes message)", Hash.keccak256(Bytes.fromDigits(digest, 2)));
  return `0x1901${domain.slice(2)}${message.slice(2)}`;
};

/** The hash Safe{Wallet} knows a message by, and which its owners sign. */
export const hash = (of: Of, digest: Hash.Hash): Hash.Hash =>
  Hash.keccak256(Bytes.fromDigits(bytesOf(of, digest), 2));
