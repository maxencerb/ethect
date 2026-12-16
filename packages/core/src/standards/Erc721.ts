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

export const balanceOf = Fn.view<[owner: _]>()("balanceOf", { inputs: [address], output: uint256 });

export const ownerOf = Fn.view<[tokenId: _]>()("ownerOf", { inputs: [uint256], output: address });

export const transferFrom = Fn.payable<[from: _, to: _, tokenId: _]>()("transferFrom", {
  inputs: [address, address, uint256],
});

export const approve = Fn.payable<[approved: _, tokenId: _]>()("approve", {
  inputs: [address, uint256],
});

export const setApprovalForAll = Fn.nonpayable<[operator: _, approved: _]>()("setApprovalForAll", {
  inputs: [address, bool],
});

export const getApproved = Fn.view<[tokenId: _]>()("getApproved", {
  inputs: [uint256],
  output: address,
});

export const isApprovedForAll = Fn.view<[owner: _, operator: _]>()("isApprovedForAll", {
  inputs: [address, address],
  output: bool,
});

// ERC-165, which the standard requires
export const supportsInterface = Fn.view<[interfaceId: _]>()("supportsInterface", {
  inputs: [bytes4],
  output: bool,
});

// the optional metadata extension
export const name = Fn.view()("name", { inputs: [], output: string });

export const symbol = Fn.view()("symbol", { inputs: [], output: string });

export const tokenURI = Fn.view<[tokenId: _]>()("tokenURI", { inputs: [uint256], output: string });

// the optional enumeration extension
export const totalSupply = Fn.view()("totalSupply", { inputs: [], output: uint256 });

export const tokenByIndex = Fn.view<[index: _]>()("tokenByIndex", {
  inputs: [uint256],
  output: uint256,
});

export const tokenOfOwnerByIndex = Fn.view<[owner: _, index: _]>()("tokenOfOwnerByIndex", {
  inputs: [address, uint256],
  output: uint256,
});

export const Transfer = Ev.make("Transfer", {
  from: indexed(address),
  to: indexed(address),
  tokenId: indexed(uint256),
});

export const Approval = Ev.make("Approval", {
  owner: indexed(address),
  approved: indexed(address),
  tokenId: indexed(uint256),
});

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

/**
 * The token, as one contract: `Erc721(NFT).ownerOf(tokenId)` reads, `Erc721(NFT).transferFrom(…)`
 * is a call to send. Its definitions are under their names on it, `Erc721.ownerOf`, as they are
 * exported one by one from `@ethect/core/Erc721`, each `safeTransferFrom` under its signature.
 */
export const Erc721 = Contract.make({
  balanceOf,
  ownerOf,
  safeTransferFrom,
  "safeTransferFrom(address,address,uint256)": safeTransferFromWithoutData,
  "safeTransferFrom(address,address,uint256,bytes)": safeTransferFromWithData,
  transferFrom,
  approve,
  setApprovalForAll,
  getApproved,
  isApprovedForAll,
  supportsInterface,
  name,
  symbol,
  tokenURI,
  totalSupply,
  tokenByIndex,
  tokenOfOwnerByIndex,
  Transfer,
  Approval,
  ApprovalForAll,
});
