/**
 * ERC-721, the non-fungible token: the nine functions and the three events
 * of EIP-721, the `supportsInterface` of ERC-165 that it requires, and its two
 * optional extensions, metadata and enumeration.
 *
 * `safeTransferFrom` is two functions. Under the name it is one that takes
 * the arguments of either, and each is under its signature.
 *
 * It declares no error. The standard has none: a token reverts with its own,
 * and `extend` adds them.
 */
import { bool, string } from "../abi/types/elementary.ts";
import { bytes4 } from "../abi/types/fixedBytes.ts";
import { address, bytes } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint256 } from "../abi/types/integers.ts";
import * as Contract from "../contract/Contract.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import { make } from "../contract/internal/contract.ts";
import { overload } from "../contract/internal/overload.ts";
import type { _ } from "../internal/names.ts";
import { extending } from "./internal/extending.ts";

// The four functions that move or approve a token are payable in the EIP.
const safeTransferFrom = Fn.payable<[from: _, to: _, tokenId: _]>()("safeTransferFrom", {
  inputs: [address, address, uint256],
});
const safeTransferFromWithData = Fn.payable<[from: _, to: _, tokenId: _, data: _]>()(
  "safeTransferFrom",
  { inputs: [address, address, uint256, bytes] },
);

const named = Contract.make({
  balanceOf: Fn.view<[owner: _]>()("balanceOf", { inputs: [address], output: uint256 }),
  ownerOf: Fn.view<[tokenId: _]>()("ownerOf", { inputs: [uint256], output: address }),
  transferFrom: Fn.payable<[from: _, to: _, tokenId: _]>()("transferFrom", {
    inputs: [address, address, uint256],
  }),
  approve: Fn.payable<[approved: _, tokenId: _]>()("approve", { inputs: [address, uint256] }),
  setApprovalForAll: Fn.nonpayable<[operator: _, approved: _]>()("setApprovalForAll", {
    inputs: [address, bool],
  }),
  getApproved: Fn.view<[tokenId: _]>()("getApproved", { inputs: [uint256], output: address }),
  isApprovedForAll: Fn.view<[owner: _, operator: _]>()("isApprovedForAll", {
    inputs: [address, address],
    output: bool,
  }),
  // ERC-165, which the standard requires
  supportsInterface: Fn.view<[interfaceId: _]>()("supportsInterface", {
    inputs: [bytes4],
    output: bool,
  }),
  // the optional metadata extension
  name: Fn.view()("name", { inputs: [], output: string }),
  symbol: Fn.view()("symbol", { inputs: [], output: string }),
  tokenURI: Fn.view<[tokenId: _]>()("tokenURI", { inputs: [uint256], output: string }),
  // the optional enumeration extension
  totalSupply: Fn.view()("totalSupply", { inputs: [], output: uint256 }),
  tokenByIndex: Fn.view<[index: _]>()("tokenByIndex", { inputs: [uint256], output: uint256 }),
  tokenOfOwnerByIndex: Fn.view<[owner: _, index: _]>()("tokenOfOwnerByIndex", {
    inputs: [address, uint256],
    output: uint256,
  }),
  Transfer: Ev.make("Transfer", {
    from: indexed(address),
    to: indexed(address),
    tokenId: indexed(uint256),
  }),
  Approval: Ev.make("Approval", {
    owner: indexed(address),
    approved: indexed(address),
    tokenId: indexed(uint256),
  }),
  ApprovalForAll: Ev.make("ApprovalForAll", {
    owner: indexed(address),
    operator: indexed(address),
    approved: bool,
  }),
});

const contract = make(
  {
    ...named.fn,
    safeTransferFrom: overload("safeTransferFrom", [safeTransferFrom, safeTransferFromWithData]),
    "safeTransferFrom(address,address,uint256)": safeTransferFrom,
    "safeTransferFrom(address,address,uint256,bytes)": safeTransferFromWithData,
  },
  named.ev,
  named.err,
);

/** The functions, unbound: `Erc721.fn.ownerOf`. */
export const fn = contract.fn;

/** The events: `Erc721.ev.Transfer`, `Erc721.ev.Approval`, `Erc721.ev.ApprovalForAll`. */
export const ev = contract.ev;

/** The errors: none. EIP-721 declares no error. */
export const err = contract.err;

/** The functions at a token: `Erc721.at(NFT).ownerOf(tokenId)`. */
export const at = contract.at;

/**
 * ERC-721 and more, in one contract: what a token adds to the standard, and the
 * errors it reverts with. It takes signatures, read as `Abi.parse` reads
 * them, or a contract.
 */
export const extend = extending(contract);
