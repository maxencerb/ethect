/**
 * ERC-1155, the multi-token: the six functions and the four events of
 * EIP-1155, the `supportsInterface` of ERC-165 that it requires, and the `uri`
 * of its optional metadata extension.
 *
 * It declares no error. The standard has none: a token reverts with its own,
 * and `Contract.extend` adds them.
 */
import { array } from "../abi/types/array.ts";
import { bool, string } from "../abi/types/elementary.ts";
import { bytes4 } from "../abi/types/fixedBytes.ts";
import { address, bytes } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint256 } from "../abi/types/integers.ts";
import * as Contract from "../contract/Contract.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";

export const balanceOf = Fn.view<[owner: _, id: _]>()("balanceOf", {
  inputs: [address, uint256],
  outputs: uint256,
});

export const balanceOfBatch = Fn.view<[owners: _, ids: _]>()("balanceOfBatch", {
  inputs: [array(address), array(uint256)],
  outputs: array(uint256),
});

export const setApprovalForAll = Fn.nonpayable<[operator: _, approved: _]>()("setApprovalForAll", {
  inputs: [address, bool],
});

export const isApprovedForAll = Fn.view<[owner: _, operator: _]>()("isApprovedForAll", {
  inputs: [address, address],
  outputs: bool,
});

export const safeTransferFrom = Fn.nonpayable<[from: _, to: _, id: _, value: _, data: _]>()(
  "safeTransferFrom",
  { inputs: [address, address, uint256, uint256, bytes] },
);

export const safeBatchTransferFrom = Fn.nonpayable<[from: _, to: _, ids: _, values: _, data: _]>()(
  "safeBatchTransferFrom",
  { inputs: [address, address, array(uint256), array(uint256), bytes] },
);

// ERC-165, which the standard requires
export const supportsInterface = Fn.view<[interfaceId: _]>()("supportsInterface", {
  inputs: [bytes4],
  outputs: bool,
});

// the optional metadata extension
export const uri = Fn.view<[id: _]>()("uri", { inputs: [uint256], outputs: string });

export const TransferSingle = Ev.make("TransferSingle", {
  operator: indexed(address),
  from: indexed(address),
  to: indexed(address),
  id: uint256,
  value: uint256,
});

export const TransferBatch = Ev.make("TransferBatch", {
  operator: indexed(address),
  from: indexed(address),
  to: indexed(address),
  ids: array(uint256),
  values: array(uint256),
});

export const ApprovalForAll = Ev.make("ApprovalForAll", {
  owner: indexed(address),
  operator: indexed(address),
  approved: bool,
});

export const URI = Ev.make("URI", { value: string, id: indexed(uint256) });

/**
 * The token, as one contract: `Erc1155(TOKEN).balanceOf(owner, id)` reads,
 * `Erc1155(TOKEN).safeTransferFrom(…)` is a call to send. Its definitions are under their names
 * on it, `Erc1155.uri`, as they are exported one by one from `@ethect/core/Erc1155`.
 */
export const Erc1155 = Contract.make({
  balanceOf,
  balanceOfBatch,
  setApprovalForAll,
  isApprovedForAll,
  safeTransferFrom,
  safeBatchTransferFrom,
  supportsInterface,
  uri,
  TransferSingle,
  TransferBatch,
  ApprovalForAll,
  URI,
});
