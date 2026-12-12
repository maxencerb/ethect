/**
 * The errors, the events and the functions of a contract, and the contract: what a file of
 * definitions is. It imports the modules it defines with. The addresses, the hashes and the
 * calls its types mention come from modules it does not import.
 */
import { Abi, Contract, Err, Ev, Fn, type _ } from "@ethect/core";
import { MarketParams, Position } from "./types.js";

// --- errors and events --------------------------------------------------------
export class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}
export class NonexistentToken extends Err.make("ERC721NonexistentToken", {
  tokenId: Abi.uint256,
}) {}
// not extended: the class as `Err.make` gives it
export const Unauthorized = Err.make("Unauthorized", {});

export class Transfer extends Ev.make("Transfer", {
  from: Abi.indexed(Abi.address),
  to: Abi.indexed(Abi.address),
  value: Abi.uint256,
}) {}
export class Named extends Ev.make("Named", {
  id: Abi.indexed(Abi.uint256),
  name: Abi.indexed(Abi.string),
  label: Abi.string,
}) {}
export const Ping = Ev.make("Ping", { at: Abi.uint48 });

export const indexedFields = Transfer.indexed;
export const signature = Transfer.signature;
export const topic = Transfer.topic;
export const selector = ExceededMaxDeposit.selector;

// --- functions: one of each definer, and each way to say what one returns --------
export const totalAssets = Fn.view()("totalAssets", { inputs: [], output: Abi.uint256 });
export const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [Abi.address],
  output: Abi.uint256,
});
export const ownerOf = Fn.view<[tokenId: _]>()("ownerOf", {
  inputs: [Abi.uint256],
  output: Abi.address,
  errors: [NonexistentToken],
});
export const getReserves = Fn.view()("getReserves", {
  inputs: [],
  outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112, blockTimestampLast: Abi.uint32 },
});
export const position = Fn.view<[id: _, user: _]>()("position", {
  inputs: [Abi.bytes32, Abi.address],
  output: Position,
});
export const mulDiv = Fn.pure<[x: _, y: _, d: _]>()("mulDiv", {
  inputs: [Abi.uint256, Abi.uint256, Abi.uint256],
  output: Abi.uint256,
});
export const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
  output: Abi.uint256,
  errors: [ExceededMaxDeposit],
});
export const supply = Fn.nonpayable<[market: _, assets: _, onBehalf: _, data: _]>()("supply", {
  inputs: [MarketParams, Abi.uint256, Abi.address, Abi.bytes],
  outputs: { assetsSupplied: Abi.uint256, sharesSupplied: Abi.uint256 },
});
export const wrap = Fn.payable()("deposit", { inputs: [] });
export const pay = Fn.payable<[to: _]>()("pay", { inputs: [Abi.address], output: Abi.bool });

// --- a contract ---------------------------------------------------------------
export const Vault = Contract.make({
  totalAssets,
  balanceOf,
  ownerOf,
  getReserves,
  position,
  deposit,
  supply,
  wrap,
  // written in the contract: one that returns nothing, and one that returns a value
  mint: Fn.nonpayable<[to: _, value: _]>()("mint", { inputs: [Abi.address, Abi.uint256] }),
  asset: Fn.view()("asset", { inputs: [], output: Abi.address }),
  Transfer,
  Named,
  ExceededMaxDeposit,
  NonexistentToken,
});
// a function of one's own over any definitions: the errors among them are those of every function
export const contractOf = <const D extends Readonly<Record<string, Fn.Any | Ev.Any | Err.Any>>>(
  definitions: D,
) => Contract.make(definitions);
export const made = contractOf({ totalAssets, Transfer, ExceededMaxDeposit });
export const vaultFn = Vault.deposit;
export const vaultEvent = Vault.Transfer;
export const vaultError = Vault.ExceededMaxDeposit;
// a contract and another: what the second declares replaces what the first had under that name
export const extended = Contract.extend(Vault, made);
export const extendedOf = <
  const Base extends Readonly<Record<string, Fn.Any | Ev.Any | Err.Any>>,
  const More extends Readonly<Record<string, Fn.Any | Ev.Any | Err.Any>>,
>(
  base: Base,
  more: More,
) => Contract.extend(base, more);
// a definition named `then` is under its kind and signature: the record is not thenable
export const thenable = Contract.make({ then: balanceOf, totalAssets });
