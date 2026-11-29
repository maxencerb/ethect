import { Effect } from "effect";
import { type Address, type Hex } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";

/** The topic of the one event the test contract emits. */
export const topic = `0x${"ab".repeat(32)}` as const;

/** What the test contract reverts with. */
export const revertData = "0xdeadbeef";

// Runtime code, hand-assembled:
//
//   CALLDATASIZE PUSH1 0x10 JUMPI        ; with calldata, go to `store`
//   PUSH4 0xdeadbeef PUSH0 MSTORE        ; without: revert(0xdeadbeef)
//   PUSH1 4 PUSH1 28 REVERT
// store:
//   JUMPDEST PUSH0 CALLDATALOAD DUP1     ; word = calldata[0..32]
//   PUSH0 SSTORE                         ; storage[0] = word
//   PUSH0 MSTORE                         ; memory[0..32] = word
//   PUSH32 topic PUSH1 32 PUSH0 LOG1     ; emit log(topic, word)
//   PUSH1 32 PUSH0 RETURN                ; return word
const runtime = `3660105763deadbeef5f526004601cfd5b5f35805f555f527f${topic.slice(2)}60205fa160205ff3`;

// Init code: PUSH1 size DUP1 PUSH1 9 PUSH0 CODECOPY PUSH0 RETURN, then the runtime code.
const initCode: Hex.Hex = `0x60${(runtime.length / 2).toString(16)}8060095f395ff3${runtime}`;

/** A 32-byte word holding `value`, as calldata for the test contract. */
export const word = (value: number): Hex.Hex => `0x${value.toString(16).padStart(64, "0")}`;

/** Deploys the test contract from `from` and returns its address. */
export const deploy = (from: Address.Address) =>
  Effect.map(
    Eth.sendTransactionSync({ from, data: initCode }),
    (receipt) => receipt.contractAddress!,
  );

/** Calls the test contract with `value`, which it stores, logs and returns; waits for the receipt. */
export const store = (from: Address.Address, contract: Address.Address, value: number) =>
  Eth.sendTransactionSync({ from, to: contract, data: word(value) });
