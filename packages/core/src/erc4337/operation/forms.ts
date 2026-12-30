/**
 * The forms of an operation. A program holds one, with a field for each thing. Entry point 0.6
 * takes the factory and the paymaster as bytes that hold their address and their data. The later
 * ones take `PackedUserOperation`, where the gas limits and the fees are packed two by two too.
 */
import { Result } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import { failed } from "../../internal/abiError.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import { DELEGATED, DELEGATED_BYTES, type V06 } from "../../rpc/shapes/bundler/UserOperation.ts";
import type { Version } from "../EntryPoint.ts";
import type { Packed, Unsigned, UserOperation } from "../UserOperation.ts";

type Written<A> = Result.Result<A, AbiError>;

/** The bytes of hex from one to another. */
const slice = (hex: Hex.Hex, from: number, to?: number): Hex.Hex =>
  `0x${hex.slice(2 + from * 2, to === undefined ? undefined : 2 + to * 2)}`;

/** A number of 16 bytes: a gas limit or a fee, as a packed operation holds them. */
const uint128 = (name: keyof Unsigned, value: bigint): Written<Hex.Hex> =>
  value >= 0n && value < 1n << 128n
    ? Result.succeed<Hex.Hex>(`0x${value.toString(16).padStart(32, "0")}`)
    : failed("OutOfRange", `Cannot pack ${name}: ${value} is no uint128`);

/** Whether a factory is the flag of a delegation, on its two bytes or filled up to an address. */
export const isDelegated = (factory: Unsigned["factory"]): boolean =>
  factory === DELEGATED || factory?.toLowerCase() === DELEGATED_BYTES;

/** Whether an operation deploys its account: one that delegates it deploys nothing. */
export const deploys = ({ factory }: Pick<Unsigned, "factory">): boolean =>
  factory !== undefined && !isDelegated(factory);

/** The factory and its data as one, and `"0x"` for an operation that deploys nothing. */
const initCodeOf = ({ factory, factoryData = "0x" }: Unsigned): Hex.Hex =>
  factory === undefined
    ? "0x"
    : Hex.concat([isDelegated(factory) ? DELEGATED_BYTES : factory, factoryData]);

const factoryOf = (initCode: Hex.Hex): Pick<Unsigned, "factory" | "factoryData"> => {
  if (initCode === "0x") return {};
  const factory = slice(initCode, 0, 20);
  return {
    factory: isDelegated(factory as Address.Address) ? DELEGATED : (factory as Address.Address),
    factoryData: slice(initCode, 20),
  };
};

/** The paymaster and its data, out of the one string that entry point 0.6 has for both. */
export const paymasterOf = (
  paymasterAndData: Hex.Hex,
): Pick<Unsigned, "paymaster" | "paymasterData"> =>
  paymasterAndData === "0x"
    ? {}
    : {
        paymaster: slice(paymasterAndData, 0, 20) as Address.Address,
        paymasterData: slice(paymasterAndData, 20),
      };

/** The flag of a delegation, in an operation for an entry point that does not know it. */
export const undelegated = (version: Version) =>
  failed(
    "InvalidValue",
    `Entry point ${version} has no factory ${DELEGATED}: leave it out of the operation`,
  );

/** The form of entry point 0.6. */
export const toV06 = ({
  factory,
  factoryData,
  paymaster,
  paymasterData = "0x",
  paymasterVerificationGasLimit: _verification,
  paymasterPostOpGasLimit: _postOp,
  ...operation
}: UserOperation): Written<V06> =>
  isDelegated(factory)
    ? undelegated("0.6")
    : Result.succeed({
        ...operation,
        initCode: initCodeOf({ factory, factoryData } as Unsigned),
        paymasterAndData: paymaster === undefined ? "0x" : Hex.concat([paymaster, paymasterData]),
      });

export const fromV06 = ({
  initCode,
  paymasterAndData,
  ...operation
}: V06): Written<UserOperation> =>
  Result.succeed({
    ...operation,
    ...factoryOf(initCode),
    ...paymasterOf(paymasterAndData),
  });

/** `PackedUserOperation`, the form of every entry point after 0.6. */
export const toPacked = (operation: UserOperation): Written<Packed> =>
  Result.gen(function* () {
    const { sender, nonce, callData, preVerificationGas, signature, paymaster } = operation;
    const limits = [
      yield* uint128("verificationGasLimit", operation.verificationGasLimit),
      yield* uint128("callGasLimit", operation.callGasLimit),
    ];
    const fees = [
      yield* uint128("maxPriorityFeePerGas", operation.maxPriorityFeePerGas),
      yield* uint128("maxFeePerGas", operation.maxFeePerGas),
    ];
    const paymasterLimits = [
      yield* uint128(
        "paymasterVerificationGasLimit",
        operation.paymasterVerificationGasLimit ?? 0n,
      ),
      yield* uint128("paymasterPostOpGasLimit", operation.paymasterPostOpGasLimit ?? 0n),
    ];
    return {
      sender,
      nonce,
      initCode: initCodeOf(operation),
      callData,
      accountGasLimits: Hex.concat(limits),
      preVerificationGas,
      gasFees: Hex.concat(fees),
      paymasterAndData:
        paymaster === undefined
          ? "0x"
          : Hex.concat([paymaster, ...paymasterLimits, operation.paymasterData ?? "0x"]),
      signature,
    };
  });

export const fromPacked = (packed: Packed): Written<UserOperation> => {
  const { accountGasLimits, gasFees, initCode, paymasterAndData, ...operation } = packed;
  for (const name of ["accountGasLimits", "gasFees"] as const) {
    if (Hex.size(packed[name]) !== 32)
      return failed("InvalidData", `Cannot unpack ${name}: it is not 32 bytes`);
  }
  if (initCode !== "0x" && Hex.size(initCode) < 20) {
    return failed(
      "InvalidData",
      "Cannot unpack initCode: it is shorter than the address of a factory",
    );
  }
  if (paymasterAndData !== "0x" && Hex.size(paymasterAndData) < 52) {
    return failed(
      "InvalidData",
      "Cannot unpack paymasterAndData: it is shorter than a paymaster and its limits",
    );
  }
  const at = (hex: Hex.Hex, from: number) => BigInt(slice(hex, from, from + 16));
  return Result.succeed({
    ...operation,
    ...factoryOf(initCode),
    verificationGasLimit: at(accountGasLimits, 0),
    callGasLimit: at(accountGasLimits, 16),
    maxPriorityFeePerGas: at(gasFees, 0),
    maxFeePerGas: at(gasFees, 16),
    ...(paymasterAndData !== "0x" && {
      paymaster: slice(paymasterAndData, 0, 20) as Address.Address,
      paymasterVerificationGasLimit: at(paymasterAndData, 20),
      paymasterPostOpGasLimit: at(paymasterAndData, 36),
      paymasterData: slice(paymasterAndData, 52),
    }),
  });
};
