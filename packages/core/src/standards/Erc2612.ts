/**
 * ERC-2612, the permit: an allowance given by a signature, in place of a transaction. The three
 * functions of the EIP, and `eip712Domain` of ERC-5267, by which a token says the domain it
 * checks signatures with. Few tokens have the last one.
 *
 * It is what a token adds to `Erc20`: `Contract.extend(Erc20, Erc2612)` is both. The `Permit`
 * module goes from an amount to a signature with it.
 */
import { array } from "../abi/types/array.ts";
import { string } from "../abi/types/elementary.ts";
import { bytes1, bytes32 } from "../abi/types/fixedBytes.ts";
import { address } from "../abi/types/hex.ts";
import { uint8, uint256 } from "../abi/types/integers.ts";
import * as Contract from "../contract/Contract.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";

/** The nonce the next permit of an owner is signed with. */
export const nonces = Fn.view<[owner: _]>()("nonces", { inputs: [address], output: uint256 });

/** The hash of the domain the token checks signatures with. */
export const DOMAIN_SEPARATOR = Fn.view()("DOMAIN_SEPARATOR", { inputs: [], output: bytes32 });

/** The domain itself (ERC-5267). `fields` has one bit per field the domain has, `name` first. */
export const eip712Domain = Fn.view()("eip712Domain", {
  inputs: [],
  outputs: {
    fields: bytes1,
    name: string,
    version: string,
    chainId: uint256,
    verifyingContract: address,
    salt: bytes32,
    extensions: array(uint256),
  },
});

/** Sets the allowance the owner signed. Anyone can send it. */
export const permit = Fn.nonpayable<
  [owner: _, spender: _, value: _, deadline: _, v: _, r: _, s: _]
>()("permit", {
  inputs: [address, address, uint256, uint256, uint8, bytes32, bytes32],
});

/**
 * The permit of a token, as one contract: `Erc2612(USDC).nonces(owner)` reads. Its definitions
 * are under their names on it, as they are exported one by one from `@ethect/core/Erc2612`.
 */
export const Erc2612 = Contract.make({ nonces, DOMAIN_SEPARATOR, eip712Domain, permit });
