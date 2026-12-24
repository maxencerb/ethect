/**
 * What the owners of a Safe sign: a transaction of it, or a message, as typed data (EIP-712) whose
 * domain is the Safe on its chain.
 *
 * ```text
 * domain       EIP712Domain(uint256 chainId, address verifyingContract)     the chain, the Safe
 * transaction  SafeTx(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas,
 *                uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver,
 *                uint256 nonce)
 * message      SafeMessage(bytes message)                                   the 32 bytes of a digest
 *
 * its bytes    0x1901 ‖ the hash of the domain ‖ the hash of the struct
 * the hash     keccak256 of its bytes: the safeTxHash
 * ```
 *
 * The three versions of the Safe hash the same way.
 */
import { Result } from "effect";
import { encodeParameters } from "../abi/codec/parameters.ts";
import { bytes32 } from "../abi/types/fixedBytes.ts";
import { address } from "../abi/types/hex.ts";
import { uint256, uint8 } from "../abi/types/integers.ts";
import type { Type } from "../abi/Type.ts";
import * as Bytes from "../crypto/bytes.ts";
import { AbiError } from "../errors/AbiError.ts";
import { SafeError } from "../internal/safeError.ts";
import type * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import type { TypedData } from "../signer/Signer.ts";
import type * as Safe from "./Safe.ts";

/** A Safe on a chain. */
export interface Of {
  readonly safe: Address.Address;
  readonly chainId: number;
}

/** What is hashed of a transaction. */
export interface Hashed extends Of {
  readonly fields: Safe.Fields;
}

const domain = ({ safe, chainId }: Of) => ({ chainId, verifyingContract: safe });

const uint = (name: string) => ({ name, type: "uint256" });

/** The operation as the contract takes it. */
export const operationOf = (operation: Safe.Fields["operation"]): 0 | 1 =>
  operation === "delegatecall" ? 1 : 0;

/** A transaction as the typed data its owners sign. */
export const typedData = (transaction: Hashed): TypedData => ({
  domain: domain(transaction),
  types: {
    SafeTx: [
      { name: "to", type: "address" },
      uint("value"),
      { name: "data", type: "bytes" },
      { name: "operation", type: "uint8" },
      uint("safeTxGas"),
      uint("baseGas"),
      uint("gasPrice"),
      { name: "gasToken", type: "address" },
      { name: "refundReceiver", type: "address" },
      uint("nonce"),
    ],
  },
  primaryType: "SafeTx",
  message: { ...transaction.fields, operation: operationOf(transaction.fields.operation) },
});

/** A digest as the typed data its owners sign, so that the Safe has signed it. */
export const messageTypedData = ({
  digest,
  ...safe
}: Of & { readonly digest: Hash.Hash }): TypedData => ({
  domain: domain(safe),
  types: { SafeMessage: [{ name: "message", type: "bytes" }] },
  primaryType: "SafeMessage",
  message: { message: digest },
});

/** `EIP712Domain(uint256 chainId,address verifyingContract)`, hashed. */
const DOMAIN = "0x47e79534a245952e8b16893a336b85a3d9ea9fa8c573f3d803afb92a79469218";
/** The type of a transaction, hashed. */
const TRANSACTION = "0xbb8310d486368db6bd6f849402fdd73ad53d316b5a4b2644ad6efe0f941286d8";
/** `SafeMessage(bytes message)`, hashed. */
const MESSAGE = "0x60b3cbf8b4a223d68d641b3b6ddf9a298e7f33710cf3d3a9d1146b5a6150fbca";

const unreadable = (what: string, message: string) =>
  new SafeError({ reason: "Unreadable", message: `${what}: ${message}` });

/** The hash of a struct: its type and its fields, a word each. */
const struct = (what: string, types: ReadonlyArray<Type<any, any>>, values: Array<unknown>) =>
  Result.mapBoth(encodeParameters([bytes32, ...types], values), {
    onSuccess: Hash.keccak256,
    onFailure: (error) =>
      unreadable(what, error instanceof AbiError ? error.message : "a field has no such value"),
  });

/** The 66 bytes whose hash is signed. */
const signed = (
  { safe, chainId }: Of,
  hashed: Result.Result<Hash.Hash, SafeError>,
): Result.Result<Hex.Hex, SafeError> =>
  Result.flatMap(
    struct(
      "This is no Safe",
      [uint256, address],
      [DOMAIN, Number.isSafeInteger(chainId) ? BigInt(chainId) : -1n, safe],
    ),
    (domain) => Result.map(hashed, (hash) => `0x1901${domain.slice(2)}${hash.slice(2)}` as Hex.Hex),
  );

const whole = (data: unknown): data is Hex.Hex => Hex.isHex(data) && data.length % 2 === 0;

/** The bytes whose hash is that of a transaction: what a contract that owns the Safe is shown. */
export const bytesOf = (transaction: Hashed): Result.Result<Hex.Hex, SafeError> => {
  const { fields } = transaction;
  const what = "This is no transaction of a Safe";
  if (!whole(fields.data))
    return Result.fail(unreadable(what, "its data is not whole bytes of hex"));
  if (!Number.isSafeInteger(fields.nonce)) {
    return Result.fail(unreadable(what, `its nonce is ${fields.nonce}`));
  }
  return signed(
    transaction,
    struct(
      what,
      [address, uint256, bytes32, uint8, uint256, uint256, uint256, address, address, uint256],
      [
        TRANSACTION,
        fields.to,
        fields.value,
        Hash.keccak256(Bytes.fromDigits(fields.data, 2)),
        operationOf(fields.operation),
        fields.safeTxGas,
        fields.baseGas,
        fields.gasPrice,
        fields.gasToken,
        fields.refundReceiver,
        BigInt(fields.nonce),
      ],
    ),
  );
};

/** The bytes whose hash is that of a message: `message` is the digest as the Safe is given it. */
export const messageBytesOf = (safe: Of, message: Hex.Hex): Result.Result<Hex.Hex, SafeError> =>
  signed(
    safe,
    struct("This is no digest", [bytes32], [MESSAGE, Hash.keccak256(Bytes.fromDigits(message, 2))]),
  );

/** The hash of such bytes. */
export const hashOf = (bytes: Hex.Hex): Hash.Hash => Hash.keccak256(Bytes.fromDigits(bytes, 2));

/** The hash the owners sign. */
export const hash = (transaction: Hashed): Result.Result<Hash.Hash, SafeError> =>
  Result.map(bytesOf(transaction), hashOf);
