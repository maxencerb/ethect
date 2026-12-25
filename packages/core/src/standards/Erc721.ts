/**
 * ERC-721, the non-fungible token: the nine functions and the three events
 * of EIP-721, the `supportsInterface` of ERC-165 that it requires, and its two
 * optional extensions, metadata and enumeration.
 *
 * `safeTransferFrom` is two functions. Under the name it is one that takes
 * the arguments of either, and each is exported under its signature:
 * `Erc721["safeTransferFrom(address,address,uint256,bytes)"]`.
 *
 * It declares no error. The standard has none: a token reverts with its own,
 * and `Contract.extend` adds them.
 */
import { bool, string } from "../abi/types/elementary.ts";
import { bytes4 } from "../abi/types/fixedBytes.ts";
import { address, bytes } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint256 } from "../abi/types/integers.ts";
import * as Contract from "../contract/Contract.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import { overload } from "../contract/internal/overload.ts";
import type { _ } from "../internal/names.ts";

// The four functions that move or approve a token are payable in the EIP.
const safeTransferFromWithoutData = Fn.payable<[from: _, to: _, tokenId: _]>()("safeTransferFrom", {
  inputs: [address, address, uint256],
});
const safeTransferFromWithData = Fn.payable<[from: _, to: _, tokenId: _, data: _]>()(
  "safeTransferFrom",
  { inputs: [address, address, uint256, bytes] },
);

/** How many tokens of the collection an account holds. */
export const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [address],
  outputs: uint256,
});

/** Who holds a token. Most collections revert for one that does not exist. */
export const ownerOf = Fn.view<[tokenId: _]>()("ownerOf", { inputs: [uint256], outputs: address });

/** Moves a token, and does not ask a contract that receives it: `safeTransferFrom` does. */
export const transferFrom = Fn.payable<[from: _, to: _, tokenId: _]>()("transferFrom", {
  inputs: [address, address, uint256],
});

/** Lets an account move one token. The zero address takes it back. */
export const approve = Fn.payable<[approved: _, tokenId: _]>()("approve", {
  inputs: [address, uint256],
});

/** Lets an account move every token of the sender, or takes it back. */
export const setApprovalForAll = Fn.nonpayable<[operator: _, approved: _]>()("setApprovalForAll", {
  inputs: [address, bool],
});

/** Who can move this one token besides its owner. The zero address for nobody. */
export const getApproved = Fn.view<[tokenId: _]>()("getApproved", {
  inputs: [uint256],
  outputs: address,
});

/** Whether an account can move every token of an owner. */
export const isApprovedForAll = Fn.view<[owner: _, operator: _]>()("isApprovedForAll", {
  inputs: [address, address],
  outputs: bool,
});

// ERC-165, which the standard requires
/** Whether the contract says that it has an interface, by its ERC-165 id. */
export const supportsInterface = Fn.view<[interfaceId: _]>()("supportsInterface", {
  inputs: [bytes4],
  outputs: bool,
});

// the optional metadata extension
/** The name of the collection. */
export const name = Fn.view("name", { outputs: string });

/** The symbol of the collection. */
export const symbol = Fn.view("symbol", { outputs: string });

/** Where the metadata of a token is. */
export const tokenURI = Fn.view<[tokenId: _]>()("tokenURI", { inputs: [uint256], outputs: string });

// the optional enumeration extension
/** How many tokens there are. In the collections that can be listed. */
export const totalSupply = Fn.view("totalSupply", { outputs: uint256 });

/** The token at a place in the list of all of them, from 0. */
export const tokenByIndex = Fn.view<[index: _]>()("tokenByIndex", {
  inputs: [uint256],
  outputs: uint256,
});

/** The token at a place in the list of those an owner holds, from 0. */
export const tokenOfOwnerByIndex = Fn.view<[owner: _, index: _]>()("tokenOfOwnerByIndex", {
  inputs: [address, uint256],
  outputs: uint256,
});

/** A token moved. From the zero address it was made, and to it it was burned. */
export const Transfer = Ev.make("Transfer", {
  from: indexed(address),
  to: indexed(address),
  tokenId: indexed(uint256),
});

/** An owner said who can move one token. */
export const Approval = Ev.make("Approval", {
  owner: indexed(address),
  approved: indexed(address),
  tokenId: indexed(uint256),
});

/** An owner said whether an account can move all of its tokens. */
export const ApprovalForAll = Ev.make("ApprovalForAll", {
  owner: indexed(address),
  operator: indexed(address),
  approved: bool,
});

/** Either of the two: the arguments say which. Each is also under its signature. */
export const safeTransferFrom = overload("safeTransferFrom", [
  safeTransferFromWithoutData,
  safeTransferFromWithData,
]);

export {
  safeTransferFromWithoutData as "safeTransferFrom(address,address,uint256)",
  safeTransferFromWithData as "safeTransferFrom(address,address,uint256,bytes)",
};

// Under a name: the sentences on its keys reach the built declaration, and an editor shows them at
// `Erc721(…).ownerOf`. Written in the call, they are lost.
const definitions = {
  /** How many tokens of the collection an account holds. */
  balanceOf,
  /** Who holds a token. Most collections revert for one that does not exist. */
  ownerOf,
  /** Moves a token, and reverts when a contract that receives it does not take it. */
  safeTransferFrom,
  "safeTransferFrom(address,address,uint256)": safeTransferFromWithoutData,
  "safeTransferFrom(address,address,uint256,bytes)": safeTransferFromWithData,
  /** Moves a token, and does not ask a contract that receives it: `safeTransferFrom` does. */
  transferFrom,
  /** Lets an account move one token. The zero address takes it back. */
  approve,
  /** Lets an account move every token of the sender, or takes it back. */
  setApprovalForAll,
  /** Who can move this one token besides its owner. The zero address for nobody. */
  getApproved,
  /** Whether an account can move every token of an owner. */
  isApprovedForAll,
  /** Whether the contract says that it has an interface, by its ERC-165 id. */
  supportsInterface,
  /** The name of the collection. */
  name,
  /** The symbol of the collection. */
  symbol,
  /** Where the metadata of a token is. */
  tokenURI,
  /** How many tokens there are. In the collections that can be listed. */
  totalSupply,
  /** The token at a place in the list of all of them, from 0. */
  tokenByIndex,
  /** The token at a place in the list of those an owner holds, from 0. */
  tokenOfOwnerByIndex,
  /** A token moved. From the zero address it was made, and to it it was burned. */
  Transfer,
  /** An owner said who can move one token. */
  Approval,
  /** An owner said whether an account can move all of its tokens. */
  ApprovalForAll,
} as const;

/**
 * The token, as one contract: `Erc721(NFT).ownerOf(tokenId)` reads, `Erc721(NFT).transferFrom(…)`
 * is a call to send. Its definitions are under their names on it, `Erc721.ownerOf`, as they are
 * exported one by one from `@ethect/core/Erc721`, each `safeTransferFrom` under its signature.
 */
export const Erc721: Contract.At<typeof definitions> = Contract.make(definitions);
