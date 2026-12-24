/**
 * The contract of a Safe, as Safe published it from 1.3.0 to 1.5.0. A function that only one
 * version has says so. Its events are those of 1.4.1 and later: 1.3.0 writes some of them, such
 * as `ExecutionSuccess`, with a field in the data that is in a topic here, and `Ev.decode` leaves
 * those logs out.
 */
import { array } from "../abi/types/array.ts";
import { bool, string } from "../abi/types/elementary.ts";
import { bytes32 } from "../abi/types/fixedBytes.ts";
import { address, bytes } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint256, uint8 } from "../abi/types/integers.ts";
import * as Contracts from "../contract/Contract.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";

// what it is
const VERSION = Fn.view()("VERSION", { inputs: [], output: string });
const nonce = Fn.view()("nonce", { inputs: [], output: uint256 });
const getThreshold = Fn.view()("getThreshold", { inputs: [], output: uint256 });
const getOwners = Fn.view()("getOwners", { inputs: [], output: array(address) });
const isOwner = Fn.view<[owner: _]>()("isOwner", { inputs: [address], output: bool });
const getModulesPaginated = Fn.view<[start: _, pageSize: _]>()("getModulesPaginated", {
  inputs: [address, uint256],
  outputs: { array: array(address), next: address },
});
const isModuleEnabled = Fn.view<[module: _]>()("isModuleEnabled", {
  inputs: [address],
  output: bool,
});
const getStorageAt = Fn.view<[slot: _, words: _]>()("getStorageAt", {
  inputs: [uint256, uint256],
  output: bytes,
});
const domainSeparator = Fn.view()("domainSeparator", { inputs: [], output: bytes32 });

// what its owners approve and run
const approvedHashes = Fn.view<[owner: _, safeTxHash: _]>()("approvedHashes", {
  inputs: [address, bytes32],
  output: uint256,
});
const getTransactionHash = Fn.view<
  [
    to: _,
    value: _,
    data: _,
    operation: _,
    safeTxGas: _,
    baseGas: _,
    gasPrice: _,
    gasToken: _,
    refundReceiver: _,
    nonce: _,
  ]
>()("getTransactionHash", {
  inputs: [address, uint256, bytes, uint8, uint256, uint256, uint256, address, address, uint256],
  output: bytes32,
});
const approveHash = Fn.nonpayable<[safeTxHash: _]>()("approveHash", { inputs: [bytes32] });
const execTransaction = Fn.payable<
  [
    to: _,
    value: _,
    data: _,
    operation: _,
    safeTxGas: _,
    baseGas: _,
    gasPrice: _,
    gasToken: _,
    refundReceiver: _,
    signatures: _,
  ]
>()("execTransaction", {
  inputs: [address, uint256, bytes, uint8, uint256, uint256, uint256, address, address, bytes],
  output: bool,
});

// what only the Safe itself may call: its owners sign a transaction to its own address
const addOwnerWithThreshold = Fn.nonpayable<[owner: _, threshold: _]>()("addOwnerWithThreshold", {
  inputs: [address, uint256],
});
const removeOwner = Fn.nonpayable<[previous: _, owner: _, threshold: _]>()("removeOwner", {
  inputs: [address, address, uint256],
});
const swapOwner = Fn.nonpayable<[previous: _, owner: _, by: _]>()("swapOwner", {
  inputs: [address, address, address],
});
const changeThreshold = Fn.nonpayable<[threshold: _]>()("changeThreshold", { inputs: [uint256] });
const enableModule = Fn.nonpayable<[module: _]>()("enableModule", { inputs: [address] });
const disableModule = Fn.nonpayable<[previous: _, module: _]>()("disableModule", {
  inputs: [address, address],
});
const setGuard = Fn.nonpayable<[guard: _]>()("setGuard", { inputs: [address] });
/** From 1.5.0. */
const setModuleGuard = Fn.nonpayable<[guard: _]>()("setModuleGuard", { inputs: [address] });
const setFallbackHandler = Fn.nonpayable<[handler: _]>()("setFallbackHandler", {
  inputs: [address],
});

// what a module calls
const execTransactionFromModule = Fn.nonpayable<[to: _, value: _, data: _, operation: _]>()(
  "execTransactionFromModule",
  { inputs: [address, uint256, bytes, uint8], output: bool },
);

// once, by the factory
const setup = Fn.nonpayable<
  [
    owners: _,
    threshold: _,
    to: _,
    data: _,
    fallbackHandler: _,
    paymentToken: _,
    payment: _,
    paymentReceiver: _,
  ]
>()("setup", {
  inputs: [array(address), uint256, address, bytes, address, address, uint256, address],
});

const SafeSetup = Ev.make("SafeSetup", {
  initiator: indexed(address),
  owners: array(address),
  threshold: uint256,
  initializer: address,
  fallbackHandler: address,
});
const ExecutionSuccess = Ev.make("ExecutionSuccess", {
  txHash: indexed(bytes32),
  payment: uint256,
});
const ExecutionFailure = Ev.make("ExecutionFailure", {
  txHash: indexed(bytes32),
  payment: uint256,
});
const ApproveHash = Ev.make("ApproveHash", {
  approvedHash: indexed(bytes32),
  owner: indexed(address),
});
const SignMsg = Ev.make("SignMsg", { msgHash: indexed(bytes32) });
const AddedOwner = Ev.make("AddedOwner", { owner: indexed(address) });
const RemovedOwner = Ev.make("RemovedOwner", { owner: indexed(address) });
const ChangedThreshold = Ev.make("ChangedThreshold", { threshold: uint256 });
const EnabledModule = Ev.make("EnabledModule", { module: indexed(address) });
const DisabledModule = Ev.make("DisabledModule", { module: indexed(address) });
const ChangedGuard = Ev.make("ChangedGuard", { guard: indexed(address) });
const ChangedFallbackHandler = Ev.make("ChangedFallbackHandler", { handler: indexed(address) });
const ExecutionFromModuleSuccess = Ev.make("ExecutionFromModuleSuccess", {
  module: indexed(address),
});
const ExecutionFromModuleFailure = Ev.make("ExecutionFromModuleFailure", {
  module: indexed(address),
});
const SafeReceived = Ev.make("SafeReceived", { sender: indexed(address), value: uint256 });

/**
 * The functions and events of a Safe, 1.3.0 to 1.5.0. `Safe.Contract(address)` holds its
 * functions there: a read is an effect, a write is a call to send, or to give to `Safe.prepare`
 * for one of those only the Safe itself may call.
 */
export const Contract = Contracts.make({
  VERSION,
  nonce,
  getThreshold,
  getOwners,
  isOwner,
  getModulesPaginated,
  isModuleEnabled,
  getStorageAt,
  domainSeparator,
  approvedHashes,
  getTransactionHash,
  approveHash,
  execTransaction,
  addOwnerWithThreshold,
  removeOwner,
  swapOwner,
  changeThreshold,
  enableModule,
  disableModule,
  setGuard,
  setModuleGuard,
  setFallbackHandler,
  execTransactionFromModule,
  setup,
  SafeSetup,
  ExecutionSuccess,
  ExecutionFailure,
  ApproveHash,
  SignMsg,
  AddedOwner,
  RemovedOwner,
  ChangedThreshold,
  EnabledModule,
  DisabledModule,
  ChangedGuard,
  ChangedFallbackHandler,
  ExecutionFromModuleSuccess,
  ExecutionFromModuleFailure,
  SafeReceived,
});
