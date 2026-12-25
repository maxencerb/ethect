/**
 * ERC-4626, the tokenized vault: the sixteen functions and the two events of
 * EIP-4626, and those of ERC-20. A vault is the token of its shares: the EIP
 * requires EIP-20, with its optional `name`, `symbol` and `decimals`.
 *
 * It declares no error. The standard has none: a vault reverts with its own,
 * and `Contract.extend` adds them.
 */
import { address } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint256 } from "../abi/types/integers.ts";
import * as Contract from "../contract/Contract.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";

// The shares are an ERC-20 token: the same functions and the same events, exported here too.
// Not its contract: `Erc20` is `@ethect/core/Erc20`'s.
import {
  allowance,
  Approval,
  approve,
  balanceOf,
  decimals,
  name,
  symbol,
  totalSupply,
  Transfer,
  transfer,
  transferFrom,
} from "./Erc20.ts";

export {
  allowance,
  Approval,
  approve,
  balanceOf,
  decimals,
  name,
  symbol,
  totalSupply,
  Transfer,
  transfer,
  transferFrom,
};

/**
 * The token a vault holds. Asked once per vault and chain, then kept for as long as the program
 * runs.
 */
export const asset = Fn.view("asset", {
  outputs: address,
  cache: { timeToLive: "Infinity", capacity: 10_000 },
});

export const totalAssets = Fn.view("totalAssets", { outputs: uint256 });

export const convertToShares = Fn.view<[assets: _]>()("convertToShares", {
  inputs: [uint256],
  outputs: uint256,
});

export const convertToAssets = Fn.view<[shares: _]>()("convertToAssets", {
  inputs: [uint256],
  outputs: uint256,
});

export const maxDeposit = Fn.view<[receiver: _]>()("maxDeposit", {
  inputs: [address],
  outputs: uint256,
});

export const previewDeposit = Fn.view<[assets: _]>()("previewDeposit", {
  inputs: [uint256],
  outputs: uint256,
});

export const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [uint256, address],
  outputs: uint256,
});

export const maxMint = Fn.view<[receiver: _]>()("maxMint", { inputs: [address], outputs: uint256 });

export const previewMint = Fn.view<[shares: _]>()("previewMint", {
  inputs: [uint256],
  outputs: uint256,
});

export const mint = Fn.nonpayable<[shares: _, receiver: _]>()("mint", {
  inputs: [uint256, address],
  outputs: uint256,
});

export const maxWithdraw = Fn.view<[owner: _]>()("maxWithdraw", {
  inputs: [address],
  outputs: uint256,
});

export const previewWithdraw = Fn.view<[assets: _]>()("previewWithdraw", {
  inputs: [uint256],
  outputs: uint256,
});

export const withdraw = Fn.nonpayable<[assets: _, receiver: _, owner: _]>()("withdraw", {
  inputs: [uint256, address, address],
  outputs: uint256,
});

export const maxRedeem = Fn.view<[owner: _]>()("maxRedeem", {
  inputs: [address],
  outputs: uint256,
});

export const previewRedeem = Fn.view<[shares: _]>()("previewRedeem", {
  inputs: [uint256],
  outputs: uint256,
});

export const redeem = Fn.nonpayable<[shares: _, receiver: _, owner: _]>()("redeem", {
  inputs: [uint256, address, address],
  outputs: uint256,
});

export const Deposit = Ev.make("Deposit", {
  sender: indexed(address),
  owner: indexed(address),
  assets: uint256,
  shares: uint256,
});

export const Withdraw = Ev.make("Withdraw", {
  sender: indexed(address),
  receiver: indexed(address),
  owner: indexed(address),
  assets: uint256,
  shares: uint256,
});

/**
 * The vault, as one contract: `Erc4626(VAULT).maxDeposit(owner)`. Its definitions are under
 * their names on it, `Erc4626.deposit`, the token's included, as they are exported one by one
 * from `@ethect/core/Erc4626`.
 */
export const Erc4626 = Contract.make({
  name,
  symbol,
  decimals,
  totalSupply,
  balanceOf,
  allowance,
  transfer,
  approve,
  transferFrom,
  Transfer,
  Approval,
  asset,
  totalAssets,
  convertToShares,
  convertToAssets,
  maxDeposit,
  previewDeposit,
  deposit,
  maxMint,
  previewMint,
  mint,
  maxWithdraw,
  previewWithdraw,
  withdraw,
  maxRedeem,
  previewRedeem,
  redeem,
  Deposit,
  Withdraw,
});
