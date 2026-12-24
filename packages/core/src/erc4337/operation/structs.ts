/**
 * An operation as a contract takes it: `UserOperation` in 0.6, `PackedUserOperation` after. Each
 * reads and writes the form a program holds.
 */
import { bytes32 } from "../../abi/types/fixedBytes.ts";
import { address, bytes } from "../../abi/types/hex.ts";
import { uint256 } from "../../abi/types/integers.ts";
import { mapOrFail } from "../../abi/types/map.ts";
import { struct } from "../../abi/types/struct.ts";
import { fromPacked, fromV06, toPacked, toV06 } from "./forms.ts";

export const v06Struct = struct({
  sender: address,
  nonce: uint256,
  initCode: bytes,
  callData: bytes,
  callGasLimit: uint256,
  verificationGasLimit: uint256,
  preVerificationGas: uint256,
  maxFeePerGas: uint256,
  maxPriorityFeePerGas: uint256,
  paymasterAndData: bytes,
  signature: bytes,
}).pipe(mapOrFail({ decode: fromV06, encode: toV06 }));

export const packedStruct = struct({
  sender: address,
  nonce: uint256,
  initCode: bytes,
  callData: bytes,
  accountGasLimits: bytes32,
  preVerificationGas: uint256,
  gasFees: bytes32,
  paymasterAndData: bytes,
  signature: bytes,
}).pipe(mapOrFail({ decode: fromPacked, encode: toPacked }));
