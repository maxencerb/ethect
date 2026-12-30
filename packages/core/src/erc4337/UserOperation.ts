/**
 * A user operation: what a smart account runs, as an entry point takes it (ERC-4337).
 *
 * `Tx.send` with `SmartAccount.signer` makes, signs and sends them. The functions here are its
 * steps, for a program that takes them one at a time.
 *
 * An operation has one form in a program, whatever its entry point. The version of the entry
 * point decides how it is written, packed and hashed.
 */
import type * as Tx from "../tx/Tx.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Authorization from "../rpc/shapes/chain/Authorization.ts";
import type * as EntryPoint from "./EntryPoint.ts";

export { hash, typedData } from "./operation/hash.ts";
export { pack, unpack } from "./operation/pack.ts";
export { logs } from "./operation/logs.ts";
export { pending } from "./operation/pending.ts";
export { prepare, prepareSponsored } from "./operation/prepare.ts";
export { reasonOf, UserOperationRefused as Refused } from "./operation/refused.ts";
export type { Reason } from "./operation/refused.ts";
export { send } from "./operation/send.ts";
export { sign } from "./operation/sign.ts";

/** What an operation pays per gas, as a transaction does. */
export interface Fees {
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
}

/**
 * The gas of an operation.
 *
 * - `callGasLimit`: for its calls. `verificationGasLimit`: to deploy the account and to check its
 *   signature.
 * - `preVerificationGas`: what the bundle spends on it outside of both, its data first of all.
 * - `paymasterVerificationGasLimit`, `paymasterPostOpGasLimit`: for the paymaster, from entry
 *   point 0.7. In 0.6 the paymaster uses the limit of the account.
 */
export interface Gas {
  readonly callGasLimit: bigint;
  readonly verificationGasLimit: bigint;
  readonly preVerificationGas: bigint;
  readonly paymasterVerificationGasLimit?: bigint;
  readonly paymasterPostOpGasLimit?: bigint;
}

/**
 * An operation without the signature of its account. Its paymaster may have signed already.
 *
 * - `factory`, `factoryData`: what deploys the account, in its first operation. The factory is
 *   `"0x7702"` when the account is an EOA that `eip7702Auth` delegates (EIP-7702).
 * - `paymaster`, `paymasterData`: who pays, when it is not the account.
 */
export interface Unsigned extends Fees, Gas {
  readonly sender: Address.Address;
  readonly nonce: bigint;
  readonly factory?: Address.Address | "0x7702";
  readonly factoryData?: Hex.Hex;
  readonly callData: Hex.Hex;
  readonly paymaster?: Address.Address;
  readonly paymasterData?: Hex.Hex;
  readonly eip7702Auth?: Authorization.Authorization;
}

/** An operation with the signature of its account: what a bundler takes. */
export interface UserOperation extends Unsigned {
  readonly signature: Hex.Hex;
}

/** What to prepare an operation with, in place of what is read or asked. */
export interface PrepareOptions extends Tx.Maxima {
  /** The name of `maxGasPrice` before. It is refused: give `maxGasPrice`, or `maxFee`. */
  readonly limit?:
    | "It is `maxGasPrice`, for a unit of gas. `maxFee` is for the whole send"
    | undefined;
  /**
   * The nonces of an account are in series, one per key. Operations on different keys can run
   * side by side once the account is there. Default: the first key of the account.
   */
  readonly nonceKey?: bigint;
  /** Default: `Bundler.fees`, lowered to what `maxGasPrice` and `maxFee` leave. */
  readonly fees?: Fees;
  /** The limits given are used as they are, and the bundler estimates the others. */
  readonly gas?: Partial<Gas>;
}

/** Where an operation runs: the same one has another hash anywhere else. */
export interface On {
  readonly entryPoint: EntryPoint.EntryPoint;
  readonly chainId: number;
}

/** An operation as an entry point from 0.7 takes it: `PackedUserOperation`. */
export interface Packed {
  readonly sender: Address.Address;
  readonly nonce: bigint;
  /** The factory and its data, `"0x"` for none. */
  readonly initCode: Hex.Hex;
  readonly callData: Hex.Hex;
  /** `verificationGasLimit`, then `callGasLimit`, 16 bytes each. */
  readonly accountGasLimits: Hex.Hex;
  readonly preVerificationGas: bigint;
  /** `maxPriorityFeePerGas`, then `maxFeePerGas`, 16 bytes each. */
  readonly gasFees: Hex.Hex;
  /** The paymaster, its two gas limits of 16 bytes each, and its data. `"0x"` for none. */
  readonly paymasterAndData: Hex.Hex;
  readonly signature: Hex.Hex;
}
