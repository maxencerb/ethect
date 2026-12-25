/** What the tests of simulation share: accounts, code placed by a state override, and contracts. */
import { Effect } from "effect";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Fn,
  type Hex,
  Signer,
  type _,
} from "../../../src/index.ts";
import { Eth, type StateOverride } from "../../../src/rpc.ts";
import { accounts } from "../../crypto/keys.ts";

/** The first two accounts of the node, with the key of the first. */
export const alice = accounts[0]!.address;
export const bob = accounts[1]!.address;
export const aliceKey = accounts[0]!.key;
export const bobKey = accounts[1]!.key;

/** A number or an address as one word, without its `0x`. */
export const word = (value: bigint | number | Hex.Hex): string =>
  (typeof value === "string" ? value.slice(2) : value.toString(16)).padStart(64, "0");

// CALLER 0 MSTORE, CALLVALUE 32 MSTORE, CALLDATASIZE 0 64 CALLDATACOPY, CALLDATASIZE 64 ADD 0 RETURN
/** Code that returns what it was called with: `[caller (32) | value (32) | calldata]`. */
export const echo = "0x3360005234602052366000604037366040016000f3";

/** What {@link echo} returns for a call. */
export const echoed = (caller: Address.Address, value: bigint, data: Hex.Hex): Hex.Hex =>
  `0x${word(caller)}${word(value)}${data.slice(2)}`;

// PUSH4 0xdeadbeef 0 MSTORE, 4 28 REVERT
/** Code that reverts with four bytes, `0xdeadbeef`. */
export const reverting = "0x63deadbeef6000526004601cfd";

/** The state in which each address has the code given for it. */
export const placed = (code: Readonly<Record<Address.Address, Hex.Hex>>) =>
  Object.fromEntries(
    Object.entries(code).map(([address, runtime]) => [address, { code: runtime }]),
  ) as StateOverride.StateOverride;

/** An address no test deploys to, told apart by its last byte. */
export const made = (last: number): Address.Address =>
  `0x${"ec".repeat(19)}${last.toString(16).padStart(2, "0")}` as Address.Address;

/** `Teller.sol`: the size of the caller's code, and ether sent back as `transfer` does. */
export const Teller = Contract.make({
  codeSize: Fn.view()("codeSize", { inputs: [], output: Abi.uint256 }),
  refund: Fn.payable()("refund", { inputs: [] }),
});

/** `Pool.sol`: a contract that sends calls and is called back by them. */
export const Pool = Contract.make({
  supplied: Fn.view()("supplied", { inputs: [], output: Abi.uint256 }),
  supply: Fn.nonpayable<[amount: _]>()("supply", { inputs: [Abi.uint256], output: Abi.uint256 }),
  supplyBack: Fn.nonpayable<[amount: _]>()("supplyBack", {
    inputs: [Abi.uint256],
    output: Abi.uint256,
  }),
});

/** A signer that holds accounts and signs nothing, and how many times it was asked for them. */
export const holding = (...accounts: ReadonlyArray<Address.Address>) => {
  let asked = 0;
  const accountsOf = Effect.sync(() => {
    asked += 1;
    return accounts;
  });
  return {
    asked: () => asked,
    provide: Effect.provideService(Signer.Sender, {
      accounts: accountsOf,
    } as unknown as Signer.Sender["Service"]),
  };
};

/** Sends a call as a transaction from `from`, and waits for its receipt. */
export const send = (from: Address.Address, call: Call.Call<unknown, unknown>) =>
  Effect.flatMap(Call.encode(call), ({ to, data, value }) =>
    Eth.sendTransactionSync({ from, ...(to && { to }), data, value }),
  );
