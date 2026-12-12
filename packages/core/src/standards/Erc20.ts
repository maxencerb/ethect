/**
 * ERC-20, the fungible token: the nine functions and the two events of
 * EIP-20, its optional `name`, `symbol` and `decimals` included. Each export is
 * a definition, and nothing else: `Erc20.transfer(to, amount)` is data, and a
 * program that uses one function ships that function.
 *
 * It declares no error. The standard has none: a token reverts with its own,
 * and `Contract.extend(Erc20, …)` adds them.
 */
import { bool, string } from "../abi/types/elementary.ts";
import { address } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint8, uint256 } from "../abi/types/integers.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";

export const name = Fn.view()("name", { inputs: [], output: string });

export const symbol = Fn.view()("symbol", { inputs: [], output: string });

export const decimals = Fn.view()("decimals", { inputs: [], output: uint8 });

export const totalSupply = Fn.view()("totalSupply", { inputs: [], output: uint256 });

export const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [address],
  output: uint256,
});

export const allowance = Fn.view<[owner: _, spender: _]>()("allowance", {
  inputs: [address, address],
  output: uint256,
});

export const transfer = Fn.nonpayable<[to: _, value: _]>()("transfer", {
  inputs: [address, uint256],
  output: bool,
});

export const approve = Fn.nonpayable<[spender: _, value: _]>()("approve", {
  inputs: [address, uint256],
  output: bool,
});

export const transferFrom = Fn.nonpayable<[from: _, to: _, value: _]>()("transferFrom", {
  inputs: [address, address, uint256],
  output: bool,
});

export const Transfer = Ev.make("Transfer", {
  from: indexed(address),
  to: indexed(address),
  value: uint256,
});

export const Approval = Ev.make("Approval", {
  owner: indexed(address),
  spender: indexed(address),
  value: uint256,
});
