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

/** What the vault holds in all, in its token. */
export const totalAssets = Fn.view("totalAssets", { outputs: uint256 });

/** How many shares an amount is worth, with no fee and for nobody in particular. */
export const convertToShares = Fn.view<[assets: _]>()("convertToShares", {
  inputs: [uint256],
  outputs: uint256,
});

/** What a number of shares is worth, with no fee and for nobody in particular. */
export const convertToAssets = Fn.view<[shares: _]>()("convertToAssets", {
  inputs: [uint256],
  outputs: uint256,
});

/** The most that can be deposited for a receiver now. */
export const maxDeposit = Fn.view<[receiver: _]>()("maxDeposit", {
  inputs: [address],
  outputs: uint256,
});

/** The shares a deposit would give now, fees taken. */
export const previewDeposit = Fn.view<[assets: _]>()("previewDeposit", {
  inputs: [uint256],
  outputs: uint256,
});

/**
 * Puts `assets` in the vault, and gives the shares to `receiver`. The vault needs an approval
 * first.
 */
export const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [uint256, address],
  outputs: uint256,
});

/** The most shares that can be made for a receiver now. */
export const maxMint = Fn.view<[receiver: _]>()("maxMint", { inputs: [address], outputs: uint256 });

/** What a number of shares would cost now, fees added. */
export const previewMint = Fn.view<[shares: _]>()("previewMint", {
  inputs: [uint256],
  outputs: uint256,
});

/** Makes exactly `shares` for `receiver`, for what they cost. The vault needs an approval first. */
export const mint = Fn.nonpayable<[shares: _, receiver: _]>()("mint", {
  inputs: [uint256, address],
  outputs: uint256,
});

/** The most an owner can take out now. */
export const maxWithdraw = Fn.view<[owner: _]>()("maxWithdraw", {
  inputs: [address],
  outputs: uint256,
});

/** The shares it would take to withdraw an amount now, fees added. */
export const previewWithdraw = Fn.view<[assets: _]>()("previewWithdraw", {
  inputs: [uint256],
  outputs: uint256,
});

/** Takes exactly `assets` out for `receiver`, for the shares of `owner` that it costs. */
export const withdraw = Fn.nonpayable<[assets: _, receiver: _, owner: _]>()("withdraw", {
  inputs: [uint256, address, address],
  outputs: uint256,
});

/** The most shares an owner can give back now. */
export const maxRedeem = Fn.view<[owner: _]>()("maxRedeem", {
  inputs: [address],
  outputs: uint256,
});

/** What a number of shares would give now, fees taken. */
export const previewRedeem = Fn.view<[shares: _]>()("previewRedeem", {
  inputs: [uint256],
  outputs: uint256,
});

/** Gives back exactly `shares` of `owner`, and sends what they are worth to `receiver`. */
export const redeem = Fn.nonpayable<[shares: _, receiver: _, owner: _]>()("redeem", {
  inputs: [uint256, address, address],
  outputs: uint256,
});

/** Somebody put assets in, and `owner` has the shares. */
export const Deposit = Ev.make("Deposit", {
  sender: indexed(address),
  owner: indexed(address),
  assets: uint256,
  shares: uint256,
});

/** Shares of `owner` were given back, and `receiver` has the assets. */
export const Withdraw = Ev.make("Withdraw", {
  sender: indexed(address),
  receiver: indexed(address),
  owner: indexed(address),
  assets: uint256,
  shares: uint256,
});

// Under a name: the sentences on its keys reach the built declaration, and an editor shows them at
// `Erc4626(…).deposit`. Written in the call, they are lost.
const definitions = {
  /** The name of the token, as `"USD Coin"`. Asked once a day per token and chain. */
  name,
  /** The symbol of the token, as `"USDC"`. Asked once a day per token and chain. */
  symbol,
  /** How many decimals an amount has: 6 for USDC. Asked once per token and chain, then kept. */
  decimals,
  /** How many shares there are, in the smallest unit. */
  totalSupply,
  /** The shares an account holds, in the smallest unit. */
  balanceOf,
  /** What is left of the amount an owner approved: `spender` can move that much of it. */
  allowance,
  /** Sends tokens of the account that sends the call: `value` in the smallest unit. */
  transfer,
  /**
   * Lets `spender` move up to `value` of the sender's tokens. It takes the place of the amount
   * before.
   */
  approve,
  /** Moves tokens of an account that approved the sender, out of what is left of its approval. */
  transferFrom,
  /** Tokens moved. From the zero address they were made, and to it they were burned. */
  Transfer,
  /** An owner said how much a spender can move. */
  Approval,
  /** The token the vault holds. Asked once per vault and chain, then kept. */
  asset,
  /** What the vault holds in all, in its token. */
  totalAssets,
  /** How many shares an amount is worth, with no fee and for nobody in particular. */
  convertToShares,
  /** What a number of shares is worth, with no fee and for nobody in particular. */
  convertToAssets,
  /** The most that can be deposited for a receiver now. */
  maxDeposit,
  /** The shares a deposit would give now, fees taken. */
  previewDeposit,
  /**
   * Puts `assets` in the vault, and gives the shares to `receiver`. The vault needs an approval
   * first.
   */
  deposit,
  /** The most shares that can be made for a receiver now. */
  maxMint,
  /** What a number of shares would cost now, fees added. */
  previewMint,
  /**
   * Makes exactly `shares` for `receiver`, for what they cost. The vault needs an approval first.
   */
  mint,
  /** The most an owner can take out now. */
  maxWithdraw,
  /** The shares it would take to withdraw an amount now, fees added. */
  previewWithdraw,
  /** Takes exactly `assets` out for `receiver`, for the shares of `owner` that it costs. */
  withdraw,
  /** The most shares an owner can give back now. */
  maxRedeem,
  /** What a number of shares would give now, fees taken. */
  previewRedeem,
  /** Gives back exactly `shares` of `owner`, and sends what they are worth to `receiver`. */
  redeem,
  /** Somebody put assets in, and `owner` has the shares. */
  Deposit,
  /** Shares of `owner` were given back, and `receiver` has the assets. */
  Withdraw,
} as const;

/**
 * The vault, as one contract: `Erc4626(VAULT).maxDeposit(owner)`. Its definitions are under
 * their names on it, `Erc4626.deposit`, the token's included, as they are exported one by one
 * from `@ethect/core/Erc4626`.
 */
export const Erc4626: Contract.At<typeof definitions> = Contract.make(definitions);
