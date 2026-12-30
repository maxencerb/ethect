/**
 * The hash of an operation: what its account signs, and the name it goes by everywhere.
 *
 * ```text
 * 0.6         keccak(abi.encode(keccak(abi.encode(the fields)), entry point, chain))
 * 0.7         the same, of the fields of the packed form
 * 0.8, 0.9    EIP-712: the packed form as typed data, in the domain of the entry point
 * ```
 *
 * In each, a field of bytes is hashed first. Two of them are not hashed as they are written:
 *
 * - `initCode` of an account that is being delegated (EIP-7702) starts with the contract it is
 *   delegated to, in place of the flag `0x7702`;
 * - `paymasterAndData` in 0.9 may end with a signature of the paymaster, given after that of the
 *   account. It is left out, and the mark that says there is one is kept.
 */
import { Effect, Result, Struct } from "effect";
import { bytes32 } from "../../abi/types/fixedBytes.ts";
import { address } from "../../abi/types/hex.ts";
import { uint256 } from "../../abi/types/integers.ts";
import { bytesOf } from "../../abi/codec/hex.ts";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import { digest } from "../../crypto/TypedData.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { abiError, about, failed } from "../../internal/abiError.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { DELEGATED } from "../../rpc/shapes/bundler/UserOperation.ts";
import type { TypedData } from "../../signer/service.ts";
import type { On, Packed, Unsigned } from "../UserOperation.ts";
import { isDelegated, toPacked, toV06, undelegated } from "./forms.ts";

type Hashed<A> = Result.Result<A, AbiError>;

const DOMAIN = { name: "ERC4337", version: "1" } as const;
const FIELDS = [
  { type: "address", name: "sender" },
  { type: "uint256", name: "nonce" },
  { type: "bytes", name: "initCode" },
  { type: "bytes", name: "callData" },
  { type: "bytes32", name: "accountGasLimits" },
  { type: "uint256", name: "preVerificationGas" },
  { type: "bytes32", name: "gasFees" },
  { type: "bytes", name: "paymasterAndData" },
] as const;

/** The hash of ABI-encoded values. No type here is one that fails with an error of its own. */
const encoded = (
  types: Parameters<typeof encodeParameters>[0],
  values: ReadonlyArray<unknown>,
): Hashed<Hash.Hash> =>
  Result.map(encodeParameters(types, values), Hash.keccak256) as Hashed<Hash.Hash>;

const bytesHash = (name: string, hex: Hex.Hex): Hashed<Hash.Hash> =>
  Result.mapBoth(bytesOf(hex), {
    onFailure: (error) => about(`Cannot hash ${name}`, error),
    onSuccess: Hash.keccak256,
  });

// keccak256("PaymasterSignature")[:8], which ends `paymasterAndData` when a signature is in it
const PAYMASTER_SIGNATURE = "0x22e325a297439656";
/**
 * The paymaster and its limits, then the length and the mark of a signature: the least there is.
 */
const SHORTEST = 2 + (52 + 2 + 8) * 2;

/** What the account signs of `paymasterAndData` in 0.9: all of it but the paymaster's signature. */
const signedByAccount = (paymasterAndData: Hex.Hex): Hashed<Hex.Hex> => {
  const { length } = paymasterAndData;
  if (length < SHORTEST || !paymasterAndData.toLowerCase().endsWith(PAYMASTER_SIGNATURE.slice(2))) {
    return Result.succeed(paymasterAndData);
  }
  const signature = Number(`0x${paymasterAndData.slice(length - 20, length - 16)}`) * 2;
  if (signature > length - SHORTEST) {
    return failed(
      "InvalidData",
      "The signature in paymasterData is said to be longer than paymasterData",
    );
  }
  // an empty signature is none: the entry point then hashes the bytes as they are
  const signed: Hex.Hex = `0x${paymasterAndData.slice(2, length - 20 - signature)}`;
  return Result.succeed(
    signature === 0 ? paymasterAndData : Hex.concat([signed, PAYMASTER_SIGNATURE]),
  );
};

/** The packed form of 0.8 and 0.9, with its two fields as they are signed. */
const toSign = (operation: Unsigned, { version }: On["entryPoint"]): Hashed<Packed> =>
  Result.gen(function* () {
    const packed = yield* toPacked({ ...operation, signature: "0x" });
    const paymasterAndData =
      version === "0.9" ? yield* signedByAccount(packed.paymasterAndData) : packed.paymasterAndData;
    const { factory, factoryData = "0x", eip7702Auth } = operation;
    if (!isDelegated(factory)) return { ...packed, paymasterAndData };
    if (eip7702Auth === undefined) {
      return yield* failed(
        "InvalidValue",
        `An operation with the factory ${DELEGATED} needs its eip7702Auth`,
      );
    }
    return {
      ...packed,
      paymasterAndData,
      initCode: Hex.concat([eip7702Auth.address, factoryData]),
    };
  });

/** The hash of the fields of 0.6. */
const v06Fields = (operation: Unsigned): Hashed<Hash.Hash> =>
  Result.gen(function* () {
    const { sender, nonce, initCode, callData, paymasterAndData, ...rest } = yield* toV06({
      ...operation,
      signature: "0x",
    });
    return yield* encoded(
      [address, uint256, bytes32, bytes32, uint256, uint256, uint256, uint256, uint256, bytes32],
      [
        sender,
        nonce,
        yield* bytesHash("initCode", initCode),
        yield* bytesHash("callData", callData),
        rest.callGasLimit,
        rest.verificationGasLimit,
        rest.preVerificationGas,
        rest.maxFeePerGas,
        rest.maxPriorityFeePerGas,
        yield* bytesHash("paymasterAndData", paymasterAndData),
      ],
    );
  });

/** The hash of the fields of 0.7. */
const v07Fields = (operation: Unsigned): Hashed<Hash.Hash> =>
  Result.gen(function* () {
    if (isDelegated(operation.factory)) return yield* undelegated("0.7");
    const packed = yield* toPacked({ ...operation, signature: "0x" });
    return yield* encoded(
      [address, uint256, bytes32, bytes32, bytes32, uint256, bytes32, bytes32],
      [
        packed.sender,
        packed.nonce,
        yield* bytesHash("initCode", packed.initCode),
        yield* bytesHash("callData", packed.callData),
        packed.accountGasLimits,
        packed.preVerificationGas,
        packed.gasFees,
        yield* bytesHash("paymasterAndData", packed.paymasterAndData),
      ],
    );
  });

/** What 0.8 and 0.9 hash. */
const typedDataOf = (operation: Unsigned, { entryPoint, chainId }: On): Hashed<TypedData> =>
  Result.map(toSign(operation, entryPoint), (packed) => ({
    domain: { ...DOMAIN, chainId, verifyingContract: entryPoint.address },
    types: { PackedUserOperation: FIELDS },
    primaryType: "PackedUserOperation",
    message: Struct.omit(packed, ["signature"]),
  }));

const hashResult = (operation: Unsigned, on: On): Hashed<Hash.Hash> => {
  const { address: entryPoint, version } = on.entryPoint;
  if (version !== "0.6" && version !== "0.7") {
    const { nonce, preVerificationGas } = operation;
    return Result.gen(function* () {
      // typed data has one reason for every value: a number out of its range has its own here
      yield* encoded([uint256, uint256], [nonce, preVerificationGas]);
      return yield* Result.mapError(digest(yield* typedDataOf(operation, on)), ({ message }) =>
        abiError("InvalidValue", message),
      );
    });
  }
  return Result.flatMap(version === "0.6" ? v06Fields(operation) : v07Fields(operation), (fields) =>
    encoded([bytes32, address, uint256], [fields, entryPoint, BigInt(on.chainId)]),
  );
};

/**
 * The hash of an operation, which its account signs and a bundler answers with. No request: it
 * is the arithmetic of the entry point.
 *
 * It fails for an operation no entry point of that version takes: a number out of its range, a
 * delegation before 0.8.
 */
export const hash = (operation: Unsigned, on: On): Effect.Effect<Hash.Hash, AbiError> =>
  Effect.suspend(() => Effect.fromResult(hashResult(operation, on)));

/**
 * What entry points 0.8 and 0.9 hash, as typed data: for an owner that signs typed data rather
 * than a digest, such as a wallet. An `AbiError` for the versions before, which hash none.
 */
export const typedData = (operation: Unsigned, on: On): Effect.Effect<TypedData, AbiError> =>
  Effect.suspend(() => {
    const { version } = on.entryPoint;
    return Effect.fromResult(
      version === "0.6" || version === "0.7"
        ? failed("InvalidValue", `Entry point ${version} hashes no typed data: sign the hash`)
        : typedDataOf(operation, on),
    );
  });
