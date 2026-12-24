import { Abi, Contract, Err, Ev, Fn, type _ } from "../../src/index.ts";

// The fixture contracts of `contracts/test/`, defined by hand as an application would. A test
// compares each with the ABI the compiler gave (`test/fixtures/contracts/`).

// --- ERC-20 -----------------------------------------------------------------

export class Transfer extends Ev.make("Transfer", {
  from: Abi.indexed(Abi.address),
  to: Abi.indexed(Abi.address),
  value: Abi.uint256,
}) {}

export class Approval extends Ev.make("Approval", {
  owner: Abi.indexed(Abi.address),
  spender: Abi.indexed(Abi.address),
  value: Abi.uint256,
}) {}

export class InsufficientBalance extends Err.make("ERC20InsufficientBalance", {
  sender: Abi.address,
  balance: Abi.uint256,
  needed: Abi.uint256,
}) {}

export class InvalidReceiver extends Err.make("ERC20InvalidReceiver", {
  receiver: Abi.address,
}) {}

export class InsufficientAllowance extends Err.make("ERC20InsufficientAllowance", {
  spender: Abi.address,
  allowance: Abi.uint256,
  needed: Abi.uint256,
}) {}

export class InvalidSpender extends Err.make("ERC20InvalidSpender", { spender: Abi.address }) {}

const erc20 = {
  name: Fn.view()("name", { inputs: [], output: Abi.string }),
  symbol: Fn.view()("symbol", { inputs: [], output: Abi.string }),
  decimals: Fn.view()("decimals", { inputs: [], output: Abi.uint8 }),
  totalSupply: Fn.view()("totalSupply", { inputs: [], output: Abi.uint256 }),
  balanceOf: Fn.view<[owner: _]>()("balanceOf", { inputs: [Abi.address], output: Abi.uint256 }),
  allowance: Fn.view<[owner: _, spender: _]>()("allowance", {
    inputs: [Abi.address, Abi.address],
    output: Abi.uint256,
  }),
  transfer: Fn.nonpayable<[to: _, value: _]>()("transfer", {
    inputs: [Abi.address, Abi.uint256],
    output: Abi.bool,
  }),
  approve: Fn.nonpayable<[spender: _, value: _]>()("approve", {
    inputs: [Abi.address, Abi.uint256],
    output: Abi.bool,
  }),
  transferFrom: Fn.nonpayable<[from: _, to: _, value: _]>()("transferFrom", {
    inputs: [Abi.address, Abi.address, Abi.uint256],
    output: Abi.bool,
  }),
  Transfer,
  Approval,
  InsufficientBalance,
  InvalidReceiver,
  InsufficientAllowance,
  InvalidSpender,
};

/** `Token.sol`: an ERC-20 anyone mints. */
export const Token = Contract.make({
  ...erc20,
  mint: Fn.nonpayable<[to: _, value: _]>()("mint", { inputs: [Abi.address, Abi.uint256] }),
});

// --- ERC-4626 ---------------------------------------------------------------

export class Deposit extends Ev.make("Deposit", {
  sender: Abi.indexed(Abi.address),
  owner: Abi.indexed(Abi.address),
  assets: Abi.uint256,
  shares: Abi.uint256,
}) {}

export class Withdraw extends Ev.make("Withdraw", {
  sender: Abi.indexed(Abi.address),
  receiver: Abi.indexed(Abi.address),
  owner: Abi.indexed(Abi.address),
  assets: Abi.uint256,
  shares: Abi.uint256,
}) {}

export class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}

export class ExceededMaxWithdraw extends Err.make("ERC4626ExceededMaxWithdraw", {
  owner: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}

/** `Vault.sol`: a small ERC-4626, one share per asset, with a cap. */
export const Vault = Contract.make({
  ...erc20,
  asset: Fn.view()("asset", { inputs: [], output: Abi.address }),
  cap: Fn.view()("cap", { inputs: [], output: Abi.uint256 }),
  totalAssets: Fn.view()("totalAssets", { inputs: [], output: Abi.uint256 }),
  maxDeposit: Fn.view<[receiver: _]>()("maxDeposit", {
    inputs: [Abi.address],
    output: Abi.uint256,
  }),
  maxWithdraw: Fn.view<[owner: _]>()("maxWithdraw", {
    inputs: [Abi.address],
    output: Abi.uint256,
  }),
  deposit: Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
    inputs: [Abi.uint256, Abi.address],
    output: Abi.uint256,
  }),
  withdraw: Fn.nonpayable<[assets: _, receiver: _, owner: _]>()("withdraw", {
    inputs: [Abi.uint256, Abi.address, Abi.address],
    output: Abi.uint256,
  }),
  Deposit,
  Withdraw,
  ExceededMaxDeposit,
  ExceededMaxWithdraw,
});

// --- ERC-721 ----------------------------------------------------------------

/** The `Transfer` of ERC-721: the signature of ERC-20's, with its three fields in topics. */
export class NftTransfer extends Ev.make("Transfer", {
  from: Abi.indexed(Abi.address),
  to: Abi.indexed(Abi.address),
  tokenId: Abi.indexed(Abi.uint256),
}) {}

export class NftApproval extends Ev.make("Approval", {
  owner: Abi.indexed(Abi.address),
  approved: Abi.indexed(Abi.address),
  tokenId: Abi.indexed(Abi.uint256),
}) {}

export class ApprovalForAll extends Ev.make("ApprovalForAll", {
  owner: Abi.indexed(Abi.address),
  operator: Abi.indexed(Abi.address),
  approved: Abi.bool,
}) {}

export class NonexistentToken extends Err.make("ERC721NonexistentToken", {
  tokenId: Abi.uint256,
}) {}

export class IncorrectOwner extends Err.make("ERC721IncorrectOwner", {
  sender: Abi.address,
  tokenId: Abi.uint256,
  owner: Abi.address,
}) {}

export class InvalidSender extends Err.make("ERC721InvalidSender", { sender: Abi.address }) {}

export class NftInvalidReceiver extends Err.make("ERC721InvalidReceiver", {
  receiver: Abi.address,
}) {}

export class InsufficientApproval extends Err.make("ERC721InsufficientApproval", {
  operator: Abi.address,
  tokenId: Abi.uint256,
}) {}

/** `Nft.sol`: an ERC-721 anyone mints. Its two `safeTransferFrom` are left out: one name, one function here. */
export const Nft = Contract.make({
  name: Fn.view()("name", { inputs: [], output: Abi.string }),
  symbol: Fn.view()("symbol", { inputs: [], output: Abi.string }),
  balanceOf: Fn.view<[owner: _]>()("balanceOf", { inputs: [Abi.address], output: Abi.uint256 }),
  ownerOf: Fn.view<[tokenId: _]>()("ownerOf", { inputs: [Abi.uint256], output: Abi.address }),
  getApproved: Fn.view<[tokenId: _]>()("getApproved", {
    inputs: [Abi.uint256],
    output: Abi.address,
  }),
  isApprovedForAll: Fn.view<[owner: _, operator: _]>()("isApprovedForAll", {
    inputs: [Abi.address, Abi.address],
    output: Abi.bool,
  }),
  mint: Fn.nonpayable<[to: _, tokenId: _]>()("mint", { inputs: [Abi.address, Abi.uint256] }),
  approve: Fn.nonpayable<[approved: _, tokenId: _]>()("approve", {
    inputs: [Abi.address, Abi.uint256],
  }),
  setApprovalForAll: Fn.nonpayable<[operator: _, approved: _]>()("setApprovalForAll", {
    inputs: [Abi.address, Abi.bool],
  }),
  transferFrom: Fn.nonpayable<[from: _, to: _, tokenId: _]>()("transferFrom", {
    inputs: [Abi.address, Abi.address, Abi.uint256],
  }),
  Transfer: NftTransfer,
  Approval: NftApproval,
  ApprovalForAll,
  NonexistentToken,
  IncorrectOwner,
  InvalidSender,
  InvalidReceiver: NftInvalidReceiver,
  InsufficientApproval,
});

// --- Probe ------------------------------------------------------------------

export class ProbeSet extends Ev.make("Set", {
  sender: Abi.indexed(Abi.address),
  value: Abi.uint256,
}) {}

export class Failed extends Err.make("Failed", { sender: Abi.address, value: Abi.uint256 }) {}

/** `Probe.sol`: who calls, a value the next call sees, a function that always reverts, one that takes ether. */
export const Probe = Contract.make({
  value: Fn.view()("value", { inputs: [], output: Abi.uint256 }),
  who: Fn.view()("who", {
    inputs: [],
    outputs: { sender: Abi.address, origin: Abi.address },
  }),
  set: Fn.nonpayable<[next: _]>()("set", { inputs: [Abi.uint256], output: Abi.uint256 }),
  fail: Fn.view()("fail", { inputs: [] }),
  pay: Fn.payable()("pay", { inputs: [], output: Abi.uint256 }),
  hook: Fn.nonpayable()("hook", {
    inputs: [],
    outputs: { erc721: Abi.bool, erc1155: Abi.bool, erc1155Batch: Abi.bool },
  }),
  signed: Fn.view<[hash: _, signature: _]>()("signed", {
    inputs: [Abi.bytes32, Abi.bytes],
    output: Abi.bool,
  }),
  poke: Fn.nonpayable()("poke", { inputs: [], outputs: { ok: Abi.bool, answer: Abi.bytes } }),
  Set: ProbeSet,
  Failed,
});

// --- Window -----------------------------------------------------------------

/** The block a call ran in and the price it paid, as the contract saw them. */
export class Closed extends Err.make("Closed", {
  number: Abi.uint256,
  time: Abi.uint256,
  baseFee: Abi.uint256,
  recipient: Abi.address,
  randomness: Abi.uint256,
  gasLimit: Abi.uint256,
  price: Abi.uint256,
}) {}

export class Taken extends Err.make("Taken", {}) {}

/** `Window.sol`: a contract that looks at the block it runs in. */
export const Window = Contract.make({
  entered: Fn.view()("entered", { inputs: [], output: Abi.uint256 }),
  look: Fn.view()("look", { inputs: [], outputs: { number: Abi.uint256, time: Abi.uint256 } }),
  enter: Fn.nonpayable<[closedAt: _]>()("enter", { inputs: [Abi.uint256] }),
  enterFirst: Fn.nonpayable()("enterFirst", { inputs: [] }),
  burn: Fn.pure()("burn", { inputs: [] }),
  refuse: Fn.pure()("refuse", { inputs: [] }),
  Closed,
  Taken,
});
