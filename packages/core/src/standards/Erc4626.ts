/**
 * ERC-4626, the tokenized vault: the sixteen functions and the two events of
 * EIP-4626, and those of ERC-20. A vault is the token of its shares: the EIP
 * requires EIP-20, with its optional `name`, `symbol` and `decimals`.
 *
 * It declares no error. The standard has none: a vault reverts with its own,
 * and `extend` adds them.
 */
import { address } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint256 } from "../abi/types/integers.ts";
import * as Contract from "../contract/Contract.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";
import { extending } from "./internal/extending.ts";
import * as Erc20 from "./Erc20.ts";

const contract = Contract.make({
  // the shares are an ERC-20 token: the same functions and the same events
  ...Erc20.fn,
  ...Erc20.ev,
  asset: Fn.view()("asset", { inputs: [], output: address }),
  totalAssets: Fn.view()("totalAssets", { inputs: [], output: uint256 }),
  convertToShares: Fn.view<[assets: _]>()("convertToShares", {
    inputs: [uint256],
    output: uint256,
  }),
  convertToAssets: Fn.view<[shares: _]>()("convertToAssets", {
    inputs: [uint256],
    output: uint256,
  }),
  maxDeposit: Fn.view<[receiver: _]>()("maxDeposit", { inputs: [address], output: uint256 }),
  previewDeposit: Fn.view<[assets: _]>()("previewDeposit", {
    inputs: [uint256],
    output: uint256,
  }),
  deposit: Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
    inputs: [uint256, address],
    output: uint256,
  }),
  maxMint: Fn.view<[receiver: _]>()("maxMint", { inputs: [address], output: uint256 }),
  previewMint: Fn.view<[shares: _]>()("previewMint", { inputs: [uint256], output: uint256 }),
  mint: Fn.nonpayable<[shares: _, receiver: _]>()("mint", {
    inputs: [uint256, address],
    output: uint256,
  }),
  maxWithdraw: Fn.view<[owner: _]>()("maxWithdraw", { inputs: [address], output: uint256 }),
  previewWithdraw: Fn.view<[assets: _]>()("previewWithdraw", {
    inputs: [uint256],
    output: uint256,
  }),
  withdraw: Fn.nonpayable<[assets: _, receiver: _, owner: _]>()("withdraw", {
    inputs: [uint256, address, address],
    output: uint256,
  }),
  maxRedeem: Fn.view<[owner: _]>()("maxRedeem", { inputs: [address], output: uint256 }),
  previewRedeem: Fn.view<[shares: _]>()("previewRedeem", {
    inputs: [uint256],
    output: uint256,
  }),
  redeem: Fn.nonpayable<[shares: _, receiver: _, owner: _]>()("redeem", {
    inputs: [uint256, address, address],
    output: uint256,
  }),
  Deposit: Ev.make("Deposit", {
    sender: indexed(address),
    owner: indexed(address),
    assets: uint256,
    shares: uint256,
  }),
  Withdraw: Ev.make("Withdraw", {
    sender: indexed(address),
    receiver: indexed(address),
    owner: indexed(address),
    assets: uint256,
    shares: uint256,
  }),
});

/** The functions, unbound: `Erc4626.fn.deposit`, and those of ERC-20. */
export const fn = contract.fn;

/** The events: `Erc4626.ev.Deposit`, `Erc4626.ev.Withdraw`, and those of ERC-20. */
export const ev = contract.ev;

/** The errors: none. EIP-4626 declares no error. */
export const err = contract.err;

/** The functions at a vault: `Erc4626.at(VAULT).deposit(assets, receiver)`. */
export const at = contract.at;

/**
 * ERC-4626 and more, in one contract: what a vault adds to the standard, and the
 * errors it reverts with. It takes signatures, read as `Abi.parse` reads
 * them, or a contract.
 */
export const extend = extending(contract);
