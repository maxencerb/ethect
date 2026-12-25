/**
 * OptimismPortal, the contract of an OP Stack chain on the chain it settles on: a deposit goes in
 * through it, and a withdrawal comes out. `OptimismPortal(base.opStack.portal).paused()` reads
 * the one of Base. `Deposit` and `Withdrawal` make the calls it takes.
 *
 * What is declared is what the portals of version 4 and later share, and each function has the
 * errors its caller can meet. An error of an administrator is a plain `Revert.Unknown`.
 */
import { array } from "../abi/types/array.ts";
import { bool } from "../abi/types/elementary.ts";
import { bytes32 } from "../abi/types/fixedBytes.ts";
import { address, bytes } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint256, uint64 } from "../abi/types/integers.ts";
import { struct } from "../abi/types/struct.ts";
import * as Contract from "../contract/Contract.ts";
import * as Err from "../contract/Err.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";

/** The withdrawal was finalised before. */
export class AlreadyFinalized extends Err.make("OptimismPortal_AlreadyFinalized") {}

/** The address called is one the portal refuses: its own, or the one of its ether. */
export class BadTarget extends Err.make("OptimismPortal_BadTarget") {}

/** The data of a deposit is past 120,000 bytes. */
export class CalldataTooLarge extends Err.make("OptimismPortal_CalldataTooLarge") {}

/** The portal is paused: nothing is proved nor finalised until it is not. */
export class CallPaused extends Err.make("OptimismPortal_CallPaused") {}

/**
 * The target is an account with delegated code that refused the call: it can be finalised again.
 */
export class DelegatedTargetCallFailed extends Err.make(
  "OptimismPortal_DelegatedTargetCallFailed",
) {}

/** The gas bought for a deposit is less than its data needs: 21,000, and 40 per byte. */
export class GasLimitTooLow extends Err.make("OptimismPortal_GasLimitTooLow") {}

/** The game is not one the portal takes: blacklisted, retired, or of another factory. */
export class ImproperDisputeGame extends Err.make("OptimismPortal_ImproperDisputeGame") {}

/**
 * The game is of a type that was not trusted when it was created, or its claim was proved false.
 */
export class InvalidDisputeGame extends Err.make("OptimismPortal_InvalidDisputeGame") {}

/** The withdrawal is not in the state of the L2 the game is about. */
export class InvalidMerkleProof extends Err.make("OptimismPortal_InvalidMerkleProof") {}

/** The state given is not the one the game claims. */
export class InvalidOutputRootProof extends Err.make("OptimismPortal_InvalidOutputRootProof") {}

/** The proof is not later than the game it was made with. */
export class InvalidProofTimestamp extends Err.make("OptimismPortal_InvalidProofTimestamp") {}

/** The game of the proof is not settled yet, or its claim was proved false. */
export class InvalidRootClaim extends Err.make("OptimismPortal_InvalidRootClaim") {}

/** The messenger of the L1 refused the message, a token's included: it can be finalised again. */
export class L1CDMCallFailed extends Err.make("OptimismPortal_L1CDMCallFailed") {}

/** The gas token of the chain is not ether: no ether goes in or out. */
export class NotAllowedOnCGTMode extends Err.make("OptimismPortal_NotAllowedOnCGTMode") {}

/**
 * The deposits of this block of the L1 buy more gas than the portal sells in one, 20,000,000 on
 * most chains: this one alone, or with those before it. A later block may take it.
 */
export class OutOfGas extends Err.make("OutOfGas") {}

/** The proof is too recent. */
export class ProofNotOldEnough extends Err.make("OptimismPortal_ProofNotOldEnough") {}

/** Nobody proved the withdrawal, or not the account that was named. */
export class Unproven extends Err.make("OptimismPortal_Unproven") {}

const depositErrors = [
  BadTarget,
  CalldataTooLarge,
  GasLimitTooLow,
  NotAllowedOnCGTMode,
  OutOfGas,
] as const;

/** What a deposit reverts with. */
export type DepositError = InstanceType<(typeof depositErrors)[number]>;

const proveErrors = [
  BadTarget,
  CallPaused,
  ImproperDisputeGame,
  InvalidDisputeGame,
  InvalidMerkleProof,
  InvalidOutputRootProof,
  InvalidProofTimestamp,
  NotAllowedOnCGTMode,
] as const;

/** What proving a withdrawal reverts with. */
export type ProveError = InstanceType<(typeof proveErrors)[number]>;

const checkErrors = [
  AlreadyFinalized,
  InvalidProofTimestamp,
  InvalidRootClaim,
  ProofNotOldEnough,
  Unproven,
] as const;

const finalizeErrors = [
  ...checkErrors,
  BadTarget,
  CallPaused,
  DelegatedTargetCallFailed,
  L1CDMCallFailed,
  NotAllowedOnCGTMode,
] as const;

/** What finalising a withdrawal reverts with. */
export type FinalizeError = InstanceType<(typeof finalizeErrors)[number]>;

/** A withdrawal, as the L2 hashed it. */
const withdrawal = struct({
  nonce: uint256,
  sender: address,
  target: address,
  value: uint256,
  gasLimit: uint256,
  data: bytes,
});

/** What an output root is the hash of: the state of the L2 at a block. */
const outputRootProof = struct({
  version: bytes32,
  stateRoot: bytes32,
  messagePasserStorageRoot: bytes32,
  latestBlockhash: bytes32,
});

/**
 * A message to the L2, with the ether and the gas it takes. The sender pays for the gas on the L1.
 */
export const depositTransaction = Fn.payable<
  [to: _, value: _, gasLimit: _, isCreation: _, data: _]
>()("depositTransaction", {
  inputs: [address, uint256, uint64, bool, bytes],
  errors: depositErrors,
});

/** Proves that the L2 started a withdrawal, in the state a dispute game claims. */
export const proveWithdrawalTransaction = Fn.nonpayable<
  [withdrawal: _, disputeGameIndex: _, outputRootProof: _, withdrawalProof: _]
>()("proveWithdrawalTransaction", {
  inputs: [withdrawal, uint256, outputRootProof, array(bytes)],
  errors: proveErrors,
});

/** Does what a withdrawal says, with the proof of the account named. */
export const finalizeWithdrawalTransactionExternalProof = Fn.nonpayable<
  [withdrawal: _, proofSubmitter: _]
>()("finalizeWithdrawalTransactionExternalProof", {
  inputs: [withdrawal, address],
  errors: finalizeErrors,
});

/** Reverts unless a withdrawal can be finalised now with the proof of the account named. */
export const checkWithdrawal = Fn.view<[withdrawalHash: _, proofSubmitter: _]>()(
  "checkWithdrawal",
  { inputs: [bytes32, address], errors: checkErrors },
);

/** Whether a withdrawal was finalised. */
export const finalizedWithdrawals = Fn.view<[withdrawalHash: _]>()("finalizedWithdrawals", {
  inputs: [bytes32],
  outputs: bool,
});

/** How many proofs a withdrawal has, by whoever made them. */
export const numProofSubmitters = Fn.view<[withdrawalHash: _]>()("numProofSubmitters", {
  inputs: [bytes32],
  outputs: uint256,
});

/** Who made a proof of a withdrawal, by its place, from 0. */
export const proofSubmitters = Fn.view<[withdrawalHash: _, index: _]>()("proofSubmitters", {
  inputs: [bytes32, uint256],
  outputs: address,
});

/** The proof an account made: the game, and when, in Unix seconds. Zeros when it made none. */
export const provenWithdrawals = Fn.view<[withdrawalHash: _, proofSubmitter: _]>()(
  "provenWithdrawals",
  { inputs: [bytes32, address], outputs: { disputeGameProxy: address, timestamp: uint64 } },
);

/** How long after a proof its withdrawal can be finalised, in seconds. */
export const proofMaturityDelaySeconds = Fn.view("proofMaturityDelaySeconds", {
  outputs: uint256,
});

/** How long after a game is resolved a withdrawal can be finalised with it, in seconds. */
export const disputeGameFinalityDelaySeconds = Fn.view("disputeGameFinalityDelaySeconds", {
  outputs: uint256,
});

/** Whether the portal is paused: nothing is proved nor finalised until it is not. */
export const paused = Fn.view("paused", { outputs: bool });

/** The contract that makes the games a withdrawal is proved with. */
export const disputeGameFactory = Fn.view("disputeGameFactory", { outputs: address });

/** The contract that says which games are trusted. The portals before version 4 have none. */
export const anchorStateRegistry = Fn.view("anchorStateRegistry", {
  outputs: address,
});

/** The contract that holds the settings of the chain. */
export const systemConfig = Fn.view("systemConfig", { outputs: address });

/** A deposit went in. `opaqueData` is its value, its gas and its data, packed. */
export const TransactionDeposited = Ev.make("TransactionDeposited", {
  from: indexed(address),
  to: indexed(address),
  version: indexed(uint256),
  opaqueData: bytes,
});

/** A withdrawal was proved. */
export const WithdrawalProven = Ev.make("WithdrawalProven", {
  withdrawalHash: indexed(bytes32),
  from: indexed(address),
  to: indexed(address),
});

/** A withdrawal was finalised. `success` says whether the call to its target succeeded. */
export const WithdrawalFinalized = Ev.make("WithdrawalFinalized", {
  withdrawalHash: indexed(bytes32),
  success: bool,
});

// Under a name: the sentences on its keys reach the built declaration, and an editor shows them at
// `OptimismPortal(…).paused`. Written in the call, they are lost.
const definitions = {
  /**
   * A message to the L2, with the ether and the gas it takes. The sender pays for the gas on the L1.
   */
  depositTransaction,
  /** Proves that the L2 started a withdrawal, in the state a dispute game claims. */
  proveWithdrawalTransaction,
  /** Does what a withdrawal says, with the proof of the account named. */
  finalizeWithdrawalTransactionExternalProof,
  /** Reverts unless a withdrawal can be finalised now with the proof of the account named. */
  checkWithdrawal,
  /** Whether a withdrawal was finalised. */
  finalizedWithdrawals,
  /** How many proofs a withdrawal has, by whoever made them. */
  numProofSubmitters,
  /** Who made a proof of a withdrawal, by its place, from 0. */
  proofSubmitters,
  /** The proof an account made: the game, and when, in Unix seconds. Zeros when it made none. */
  provenWithdrawals,
  /** How long after a proof its withdrawal can be finalised, in seconds. */
  proofMaturityDelaySeconds,
  /** How long after a game is resolved a withdrawal can be finalised with it, in seconds. */
  disputeGameFinalityDelaySeconds,
  /** Whether the portal is paused: nothing is proved nor finalised until it is not. */
  paused,
  /** The contract that makes the games a withdrawal is proved with. */
  disputeGameFactory,
  /** The contract that says which games are trusted. The portals before version 4 have none. */
  anchorStateRegistry,
  /** The contract that holds the settings of the chain. */
  systemConfig,
  /** A deposit went in. `opaqueData` is its value, its gas and its data, packed. */
  TransactionDeposited,
  /** A withdrawal was proved. */
  WithdrawalProven,
  /** A withdrawal was finalised. `success` says whether the call to its target succeeded. */
  WithdrawalFinalized,
} as const;

/**
 * The portal, as one contract: `OptimismPortal(base.opStack.portal).paused()`. Its definitions
 * are under their names on it, as they are exported one by one from
 * `@ethect/core/op-stack/OptimismPortal`.
 */
export const OptimismPortal: Contract.At<typeof definitions> = Contract.make(definitions);
