/**
 * ERC-6909, many tokens in one contract, each under an id: the seven functions and the three events
 * of EIP-6909, the `supportsInterface` of ERC-165 that it requires, and its three optional
 * extensions, metadata, content URI and token supply. The claims of the pool manager of Uniswap v4
 * are such tokens.
 *
 * It declares no error. The standard has none: a token reverts with its own, and `Contract.extend`
 * adds them.
 */
import { bool, string } from "../abi/types/elementary.ts";
import { bytes4 } from "../abi/types/fixedBytes.ts";
import { address } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint256, uint8 } from "../abi/types/integers.ts";
import * as Contract from "../contract/Contract.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";

/** How much an account holds of the token `id`. */
export const balanceOf = Fn.view<[owner: _, id: _]>()("balanceOf", {
  inputs: [address, uint256],
  outputs: uint256,
});

/** How much of the token `id` an account can still move for an owner. An operator needs none. */
export const allowance = Fn.view<[owner: _, spender: _, id: _]>()("allowance", {
  inputs: [address, address, uint256],
  outputs: uint256,
});

/** Whether an account can move every token of an owner, whatever its allowance. */
export const isOperator = Fn.view<[owner: _, spender: _]>()("isOperator", {
  inputs: [address, address],
  outputs: bool,
});

/** Moves `amount` of the token `id` of the sender. A contract that receives it is not asked. */
export const transfer = Fn.nonpayable<[receiver: _, id: _, amount: _]>()("transfer", {
  inputs: [address, uint256, uint256],
  outputs: bool,
});

/**
 * Moves `amount` of the token `id` of another account, which let the sender do it: with an allowance
 * for the id, or as its operator.
 */
export const transferFrom = Fn.nonpayable<[sender: _, receiver: _, id: _, amount: _]>()(
  "transferFrom",
  { inputs: [address, address, uint256, uint256], outputs: bool },
);

/** Lets an account move `amount` of the token `id` of the sender. It replaces what it could move. */
export const approve = Fn.nonpayable<[spender: _, id: _, amount: _]>()("approve", {
  inputs: [address, uint256, uint256],
  outputs: bool,
});

/** Lets an account move every token of the sender, of every id, or takes it back. */
export const setOperator = Fn.nonpayable<[spender: _, approved: _]>()("setOperator", {
  inputs: [address, bool],
  outputs: bool,
});

// ERC-165, which the standard requires
/** Whether the contract says that it has an interface, by its ERC-165 id. */
export const supportsInterface = Fn.view<[interfaceId: _]>()("supportsInterface", {
  inputs: [bytes4],
  outputs: bool,
});

// the optional metadata extension
/** The name of the token `id`. */
export const name = Fn.view<[id: _]>()("name", { inputs: [uint256], outputs: string });

/** The symbol of the token `id`. */
export const symbol = Fn.view<[id: _]>()("symbol", { inputs: [uint256], outputs: string });

/**
 * How many decimals an amount of the token `id` has. Asked at each read: a contract can answer 0 for
 * an id until it is told, where the decimals of an ERC-20 do not change.
 */
export const decimals = Fn.view<[id: _]>()("decimals", { inputs: [uint256], outputs: uint8 });

// the optional content URI extension
/** Where the metadata of the contract is. */
export const contractURI = Fn.view("contractURI", { outputs: string });

/** Where the metadata of the token `id` is. `{id}` in it stands for the id. */
export const tokenURI = Fn.view<[id: _]>()("tokenURI", { inputs: [uint256], outputs: string });

// the optional token supply extension
/** How much there is of the token `id`. */
export const totalSupply = Fn.view<[id: _]>()("totalSupply", {
  inputs: [uint256],
  outputs: uint256,
});

/**
 * Some of a token moved, and who asked for it. From the zero address it was made, and to it it was
 * burned.
 */
export const Transfer = Ev.make("Transfer", {
  caller: address,
  sender: indexed(address),
  receiver: indexed(address),
  id: indexed(uint256),
  amount: uint256,
});

/** An owner said whether an account can move all of its tokens. */
export const OperatorSet = Ev.make("OperatorSet", {
  owner: indexed(address),
  spender: indexed(address),
  approved: bool,
});

/** An owner said how much of the token `id` an account can move. */
export const Approval = Ev.make("Approval", {
  owner: indexed(address),
  spender: indexed(address),
  id: indexed(uint256),
  amount: uint256,
});

// Under a name: the sentences on its keys reach the built declaration, and an editor shows them at
// `Erc6909(…).decimals`. Written in the call, they are lost.
const definitions = {
  /** How much an account holds of the token `id`. */
  balanceOf,
  /** How much of the token `id` an account can still move for an owner. An operator needs none. */
  allowance,
  /** Whether an account can move every token of an owner, whatever its allowance. */
  isOperator,
  /** Moves `amount` of the token `id` of the sender. A contract that receives it is not asked. */
  transfer,
  /**
   * Moves `amount` of the token `id` of another account, which let the sender do it: with an
   * allowance for the id, or as its operator.
   */
  transferFrom,
  /** Lets an account move `amount` of the token `id` of the sender. It replaces what it could move. */
  approve,
  /** Lets an account move every token of the sender, of every id, or takes it back. */
  setOperator,
  /** Whether the contract says that it has an interface, by its ERC-165 id. */
  supportsInterface,
  /** The name of the token `id`. */
  name,
  /** The symbol of the token `id`. */
  symbol,
  /**
   * How many decimals an amount of the token `id` has. Asked at each read: a contract can answer 0
   * for an id until it is told, where the decimals of an ERC-20 do not change.
   */
  decimals,
  /** Where the metadata of the contract is. */
  contractURI,
  /** Where the metadata of the token `id` is. `{id}` in it stands for the id. */
  tokenURI,
  /** How much there is of the token `id`. */
  totalSupply,
  /**
   * Some of a token moved, and who asked for it. From the zero address it was made, and to it it was
   * burned.
   */
  Transfer,
  /** An owner said whether an account can move all of its tokens. */
  OperatorSet,
  /** An owner said how much of the token `id` an account can move. */
  Approval,
} as const;

/**
 * The tokens, as one contract: `Erc6909(TOKENS).balanceOf(owner, id)` reads,
 * `Erc6909(TOKENS).transfer(…)` is a call to send. Its definitions are under their names on it,
 * `Erc6909.decimals`, as they are exported one by one from `@ethect/core/Erc6909`.
 */
export const Erc6909: Contract.At<typeof definitions> = Contract.make(definitions);
