/**
 * ERC-20, the fungible token: the nine functions and the two events of
 * EIP-20, its optional `name`, `symbol` and `decimals` included. `Erc20` is the
 * contract: `Erc20(USDC).balanceOf(owner)`. Each definition is also exported
 * alone: a program that imports `balanceOf` from `@ethect/core/Erc20` ships that
 * function, `balanceOf(owner).at(USDC)`.
 *
 * It declares no error. The standard has none: a token reverts with its own,
 * and `Contract.extend(Erc20, …)` adds them.
 *
 * `decimals` is asked once per token and chain, for as long as the program runs, and `name` and
 * `symbol` once a day. A read past what is kept: `Erc20(token).symbol().pipe(Call.uncached)`.
 *
 * `name` and `symbol` read both shapes tokens answer: a `string`, and text in 32
 * bytes, as MKR and SAI answer. A program reads any token one way. `Tx.simulate` gives
 * `true` for a `transfer`, an `approve` or a `transferFrom` that returned nothing, as USDT's do.
 */
import { bool, string } from "../abi/types/elementary.ts";
import { address } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint8, uint256 } from "../abi/types/integers.ts";
import * as Contract from "../contract/Contract.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";
import { oneOf } from "../abi/types/oneOf.ts";
import { orNothing } from "./internal/success.ts";
import { text32 } from "./internal/text32.ts";

// A string, else text in 32 bytes, as DSToken (MKR, SAI) answers: a program reads any token one
// way. A string is tried first: it is two words at least, so 32 bytes never decode as one.
const text = oneOf([string, text32]);

// A token can change its name: it is asked once a day per token and chain. What never changes says
// so, and is kept for good. The lists of tokens that wallets and exchanges show are longer than the
// 1,000 answers a function keeps by default.
/**
 * The token's name, as a string, from a token that answers a `bytes32` too, as MKR does (`"Maker"`).
 * Asked once a day per token and chain: a token can change it.
 */
export const name = Fn.view("name", {
  outputs: text,
  cache: { timeToLive: "1 day", capacity: 10_000 },
});

/**
 * The token's symbol, as a string, from a token that answers a `bytes32` too, as MKR does (`"MKR"`).
 * Asked once a day per token and chain: a token can change it.
 */
export const symbol = Fn.view("symbol", {
  outputs: text,
  cache: { timeToLive: "1 day", capacity: 10_000 },
});

/**
 * How many decimals an amount of the token has: 6 for USDC. Asked once per token and chain, then
 * kept for as long as the program runs.
 */
export const decimals = Fn.view("decimals", {
  outputs: uint8,
  cache: { timeToLive: "Infinity", capacity: 10_000 },
});

/** How many tokens there are, in the smallest unit. */
export const totalSupply = Fn.view("totalSupply", { outputs: uint256 });

/** What an account holds, in the smallest unit of the token. */
export const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [address],
  outputs: uint256,
});

/** What is left of the amount an owner approved: `spender` can move that much of it. */
export const allowance = Fn.view<[owner: _, spender: _]>()("allowance", {
  inputs: [address, address],
  outputs: uint256,
});

// USDT and others return nothing where the EIP says `bool`: a program sends any token one way.
/** Sends tokens of the account that sends the call: `value` in the smallest unit. */
export const transfer = orNothing(
  Fn.nonpayable<[to: _, value: _]>()("transfer", {
    inputs: [address, uint256],
    outputs: bool,
  }),
);

/**
 * Lets `spender` move up to `value` of the sender's tokens. It takes the place of the amount
 * before.
 */
export const approve = orNothing(
  Fn.nonpayable<[spender: _, value: _]>()("approve", {
    inputs: [address, uint256],
    outputs: bool,
  }),
);

/** Moves tokens of an account that approved the sender, out of what is left of its approval. */
export const transferFrom = orNothing(
  Fn.nonpayable<[from: _, to: _, value: _]>()("transferFrom", {
    inputs: [address, address, uint256],
    outputs: bool,
  }),
);

/** Tokens moved. From the zero address they were made, and to it they were burned. */
export const Transfer = Ev.make("Transfer", {
  from: indexed(address),
  to: indexed(address),
  value: uint256,
});

/** An owner said how much a spender can move. */
export const Approval = Ev.make("Approval", {
  owner: indexed(address),
  spender: indexed(address),
  value: uint256,
});

// Under a name: the sentences on its keys reach the built declaration, and an editor shows them at
// `Erc20(…).transfer`. Written in the call, they are lost.
const definitions = {
  /** The name of the token, as `"USD Coin"`. Asked once a day per token and chain. */
  name,
  /** The symbol of the token, as `"USDC"`. Asked once a day per token and chain. */
  symbol,
  /** How many decimals an amount has: 6 for USDC. Asked once per token and chain, then kept. */
  decimals,
  /** How many tokens there are, in the smallest unit. */
  totalSupply,
  /** What an account holds, in the smallest unit of the token. */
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
} as const;

/**
 * The token, as one contract: `Erc20(USDC).balanceOf(owner)` reads, `Erc20(USDC).transfer(to,
 * amount)` is a call to send. Its definitions are under their names on it, `Erc20.transfer`,
 * as they are exported one by one from `@ethect/core/Erc20`.
 */
export const Erc20: Contract.At<typeof definitions> = Contract.make(definitions);
