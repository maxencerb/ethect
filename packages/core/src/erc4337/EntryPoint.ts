/**
 * The entry points of ERC-4337: the contract that runs user operations. There is one per
 * version, at the same address on every chain, and a smart account is made for one of them.
 */
import { array } from "../abi/types/array.ts";
import { bool, string } from "../abi/types/elementary.ts";
import { bytes32 } from "../abi/types/fixedBytes.ts";
import { address, bytes } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint192, uint256 } from "../abi/types/integers.ts";
import { mapOrFail } from "../abi/types/map.ts";
import { struct } from "../abi/types/struct.ts";
import type * as Call from "../call/Call.ts";
import * as Definitions from "../contract/Contract.ts";
import * as Err from "../contract/Err.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { _ } from "../internal/names.ts";
import type * as Address from "../primitives/Address.ts";
import { fromPacked, fromV06, toPacked, toV06 } from "./operation/forms.ts";
import type * as UserOperation from "./UserOperation.ts";

/** What tells the forms of an operation apart, and how each is hashed. */
export type Version = "0.6" | "0.7" | "0.8" | "0.9";

/** An entry point: one of the four below, or one of the same version at another address. */
export interface EntryPoint {
  readonly version: Version;
  readonly address: Address.Address;
}

/** Entry point 0.6, which Coinbase Smart Wallet is made for. */
export const v06: EntryPoint = {
  version: "0.6",
  address: "0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789" as Address.Address,
};

/** Entry point 0.7. */
export const v07: EntryPoint = {
  version: "0.7",
  address: "0x0000000071727de22e5e9d8baf0edac6f37da032" as Address.Address,
};

/** Entry point 0.8, the first that an account hashes as typed data, and that knows EIP-7702. */
export const v08: EntryPoint = {
  version: "0.8",
  address: "0x4337084d9e255ff0702461cf8895ce9e3b5ff108" as Address.Address,
};

/** Entry point 0.9. */
export const v09: EntryPoint = {
  version: "0.9",
  address: "0x433709009b8330fda32311df1c2afa402ed8d009" as Address.Address,
};

// Named outside of the contract: read from it, they would keep the whole of it in a program that
// only sends operations.
const FailedOp = Err.make("FailedOp", { opIndex: uint256, reason: string });
const FailedOpWithRevert = Err.make("FailedOpWithRevert", {
  opIndex: uint256,
  reason: string,
  inner: bytes,
});

/**
 * What every version has, as a contract: `EntryPoint.Contract(account.entryPoint.address)`.
 *
 * - `getNonce(sender, key)`: the nonce of the next operation of an account, on one of its keys.
 * - `balanceOf(account)`, `depositTo(account)`, `withdrawTo(to, amount)`: what an account or a
 *   paymaster left here to pay for its operations.
 * - `UserOperationEvent`: an operation ran, with its cost. `UserOperationRevertReason`: its calls
 *   reverted. `AccountDeployed`: it was the first of its account.
 * - `FailedOp`, `FailedOpWithRevert`: the entry point refused an operation of a bundle.
 */
export const Contract = Definitions.make({
  getNonce: Fn.view<[sender: _, key: _]>()("getNonce", {
    inputs: [address, uint192],
    output: uint256,
  }),
  balanceOf: Fn.view<[account: _]>()("balanceOf", { inputs: [address], output: uint256 }),
  depositTo: Fn.payable<[account: _]>()("depositTo", { inputs: [address] }),
  withdrawTo: Fn.nonpayable<[withdrawAddress: _, withdrawAmount: _]>()("withdrawTo", {
    inputs: [address, uint256],
  }),
  UserOperationEvent: Ev.make("UserOperationEvent", {
    userOpHash: indexed(bytes32),
    sender: indexed(address),
    paymaster: indexed(address),
    nonce: uint256,
    success: bool,
    actualGasCost: uint256,
    actualGasUsed: uint256,
  }),
  UserOperationRevertReason: Ev.make("UserOperationRevertReason", {
    userOpHash: indexed(bytes32),
    sender: indexed(address),
    nonce: uint256,
    revertReason: bytes,
  }),
  AccountDeployed: Ev.make("AccountDeployed", {
    userOpHash: indexed(bytes32),
    sender: indexed(address),
    factory: address,
    paymaster: address,
  }),
  FailedOp,
  FailedOpWithRevert,
});

// The operations as each version takes them: `UserOperation` in 0.6, `PackedUserOperation` after.
const v06Struct = struct({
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

const packedStruct = struct({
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

const handleV06 = Fn.nonpayable<[operations: _, beneficiary: _]>()("handleOps", {
  inputs: [array(v06Struct), address],
  errors: [FailedOp],
});
const handlePacked = Fn.nonpayable<[operations: _, beneficiary: _]>()("handleOps", {
  inputs: [array(packedStruct), address],
  errors: [FailedOp, FailedOpWithRevert],
});

/** What {@link handleOps} runs, and where. */
export interface HandleOptions {
  readonly entryPoint: EntryPoint;
  readonly operations: ReadonlyArray<UserOperation.UserOperation>;
  /** Who is given what the operations pay for their gas. */
  readonly beneficiary: Address.Address;
}

/** The failures of {@link handleOps}: which operation of the bundle was refused, and why. */
export type Refusal = InstanceType<typeof FailedOp> | InstanceType<typeof FailedOpWithRevert>;

/**
 * Operations as a call, for a program that is its own bundler: `Tx.send` it from an account
 * that has ether. The operations are packed as the version of the entry point takes them.
 */
export const handleOps = (
  options: HandleOptions,
): Call.Write<void, Refusal, "nonpayable", AbiError> => {
  const { entryPoint, operations, beneficiary } = options;
  const data =
    entryPoint.version === "0.6"
      ? handleV06(operations, beneficiary)
      : handlePacked(operations, beneficiary);
  return data.at(entryPoint.address);
};
