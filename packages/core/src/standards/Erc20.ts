/**
 * ERC-20, the fungible token: the nine functions and the two events of
 * EIP-20, its optional `name`, `symbol` and `decimals` included.
 *
 * It declares no error. The standard has none: a token reverts with its own,
 * and `extend` adds them.
 */
import { bool, string } from "../abi/types/elementary.ts";
import { address } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint8, uint256 } from "../abi/types/integers.ts";
import * as Contract from "../contract/Contract.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";
import { extending } from "./internal/extending.ts";

const contract = Contract.make({
  name: Fn.view()("name", { inputs: [], output: string }),
  symbol: Fn.view()("symbol", { inputs: [], output: string }),
  decimals: Fn.view()("decimals", { inputs: [], output: uint8 }),
  totalSupply: Fn.view()("totalSupply", { inputs: [], output: uint256 }),
  balanceOf: Fn.view<[owner: _]>()("balanceOf", { inputs: [address], output: uint256 }),
  allowance: Fn.view<[owner: _, spender: _]>()("allowance", {
    inputs: [address, address],
    output: uint256,
  }),
  transfer: Fn.nonpayable<[to: _, value: _]>()("transfer", {
    inputs: [address, uint256],
    output: bool,
  }),
  approve: Fn.nonpayable<[spender: _, value: _]>()("approve", {
    inputs: [address, uint256],
    output: bool,
  }),
  transferFrom: Fn.nonpayable<[from: _, to: _, value: _]>()("transferFrom", {
    inputs: [address, address, uint256],
    output: bool,
  }),
  Transfer: Ev.make("Transfer", {
    from: indexed(address),
    to: indexed(address),
    value: uint256,
  }),
  Approval: Ev.make("Approval", {
    owner: indexed(address),
    spender: indexed(address),
    value: uint256,
  }),
});

/** The functions, unbound: `Erc20.fn.balanceOf`. */
export const fn = contract.fn;

/** The events: `Erc20.ev.Transfer`, `Erc20.ev.Approval`. */
export const ev = contract.ev;

/** The errors: none. EIP-20 declares no error. */
export const err = contract.err;

/** The functions at a token: `Erc20.at(USDC).balanceOf(owner)`. */
export const at = contract.at;

/**
 * ERC-20 and more, in one contract: what a token adds to the standard, and the
 * errors it reverts with. It takes signatures, read as `Abi.parse` reads
 * them, or a contract.
 */
export const extend = extending(contract);
