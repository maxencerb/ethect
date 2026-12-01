/**
 * ERC-1155, the multi-token: the six functions and the four events of
 * EIP-1155, the `supportsInterface` of ERC-165 that it requires, and the `uri`
 * of its optional metadata extension.
 *
 * It declares no error. The standard has none: a token reverts with its own,
 * and `extend` adds them.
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
import { extending } from "./internal/extending.ts";

const contract = Contract.make({
  balanceOf: Fn.view<[owner: _, id: _]>()("balanceOf", {
    inputs: [address, uint256],
    output: uint256,
  }),
  balanceOfBatch: Fn.view<[owners: _, ids: _]>()("balanceOfBatch", {
    inputs: [array(address), array(uint256)],
    output: array(uint256),
  }),
  setApprovalForAll: Fn.nonpayable<[operator: _, approved: _]>()("setApprovalForAll", {
    inputs: [address, bool],
  }),
  isApprovedForAll: Fn.view<[owner: _, operator: _]>()("isApprovedForAll", {
    inputs: [address, address],
    output: bool,
  }),
  safeTransferFrom: Fn.nonpayable<[from: _, to: _, id: _, value: _, data: _]>()(
    "safeTransferFrom",
    { inputs: [address, address, uint256, uint256, bytes] },
  ),
  safeBatchTransferFrom: Fn.nonpayable<[from: _, to: _, ids: _, values: _, data: _]>()(
    "safeBatchTransferFrom",
    { inputs: [address, address, array(uint256), array(uint256), bytes] },
  ),
  // ERC-165, which the standard requires
  supportsInterface: Fn.view<[interfaceId: _]>()("supportsInterface", {
    inputs: [bytes4],
    output: bool,
  }),
  // the optional metadata extension
  uri: Fn.view<[id: _]>()("uri", { inputs: [uint256], output: string }),
  TransferSingle: Ev.make("TransferSingle", {
    operator: indexed(address),
    from: indexed(address),
    to: indexed(address),
    id: uint256,
    value: uint256,
  }),
  TransferBatch: Ev.make("TransferBatch", {
    operator: indexed(address),
    from: indexed(address),
    to: indexed(address),
    ids: array(uint256),
    values: array(uint256),
  }),
  ApprovalForAll: Ev.make("ApprovalForAll", {
    owner: indexed(address),
    operator: indexed(address),
    approved: bool,
  }),
  URI: Ev.make("URI", { value: string, id: indexed(uint256) }),
});

/** The functions, unbound: `Erc1155.fn.balanceOfBatch`. */
export const fn = contract.fn;

/** The events: `Erc1155.ev.TransferSingle`, `TransferBatch`, `ApprovalForAll`, `URI`. */
export const ev = contract.ev;

/** The errors: none. EIP-1155 declares no error. */
export const err = contract.err;

/** The functions at a token: `Erc1155.at(TOKEN).balanceOf(owner, id)`. */
export const at = contract.at;

/**
 * ERC-1155 and more, in one contract: what a token adds to the standard, and the
 * errors it reverts with. It takes signatures, read as `Abi.parse` reads
 * them, or a contract.
 */
export const extend = extending(contract);
