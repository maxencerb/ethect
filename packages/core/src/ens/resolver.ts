/**
 * The Universal Resolver: one contract that finds the resolver of a name and
 * asks it, and the functions of a resolver it is asked with.
 */
import * as Abi from "../abi/Abi.ts";
import { HttpError } from "../call/ccip/batch.ts";
import * as Err from "../contract/Err.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";

/** The Universal Resolver on mainnet. */
export { ENS_UNIVERSAL_RESOLVER as mainnet } from "../internal/addresses.ts";

/** The name has no resolver. */
export class ResolverNotFound extends Err.make("ResolverNotFound", { name: Abi.bytes }) {}

/** The resolver of the name is an address without code. */
export class ResolverNotContract extends Err.make("ResolverNotContract", {
  name: Abi.bytes,
  resolver: Abi.address,
}) {}

/** The resolver does not know the kind of record asked for. */
export class UnsupportedResolverProfile extends Err.make("UnsupportedResolverProfile", {
  selector: Abi.bytes4,
}) {}

/** The primary name of the address does not point back to it. */
export class ReverseAddressMismatch extends Err.make("ReverseAddressMismatch", {
  primary: Abi.string,
  primaryAddress: Abi.bytes,
}) {}

/** The resolver reverted, with `errorData`. */
export class ResolverError extends Err.make("ResolverError", { errorData: Abi.bytes }) {}

const errors = [
  ResolverNotFound,
  ResolverNotContract,
  UnsupportedResolverProfile,
  ReverseAddressMismatch,
  ResolverError,
  HttpError,
] as const;

/** What the Universal Resolver reverts with in place of an answer. */
export type Refusal = InstanceType<(typeof errors)[number]>;

/** Asks the resolver of a name, DNS-encoded, with `data`: a call of one of the functions below. */
export const resolve = Fn.view<[name: _, data: _, gateways: _]>()("resolveWithGateways", {
  inputs: [Abi.bytes, Abi.bytes, Abi.array(Abi.string)],
  outputs: { result: Abi.bytes, resolver: Abi.address },
  errors,
});

/**
 * The resolver of a name, DNS-encoded: its own, else the one of the closest parent that has
 * one (ENSIP-10). The zero address when there is none. For a name of ENSv1 it is a relay, the
 * same for all of them, which says with {@link getResolver} the one it asks.
 */
export const findResolver = Fn.view<[name: _]>()("findResolver", {
  inputs: [Abi.bytes],
  outputs: { resolver: Abi.address, node: Abi.bytes32, offset: Abi.uint256 },
});

/** The resolver behind a relay, and whether it is on another chain (`ICompositeResolver`). */
export const getResolver = Fn.view<[name: _]>()("getResolver", {
  inputs: [Abi.bytes],
  outputs: { resolver: Abi.address, offchain: Abi.bool },
});

/** Whether a contract has an interface (ERC-165). */
export const supportsInterface = Fn.view<[id: _]>()("supportsInterface", {
  inputs: [Abi.bytes4],
  outputs: Abi.bool,
});

/** ERC-165: `text(bytes32,string)`, which a resolver of ENSv1 that keeps text records has. */
export const TEXT_BY_NODE = "0x59d1d43c";

/** Several calls of a resolver in one. Asked with none, it says whether the resolver has it. */
export const multicall = Fn.view<[calls: _]>()("multicall", {
  inputs: [Abi.array(Abi.bytes)],
  outputs: Abi.array(Abi.bytes),
});

/** The primary name of an address on the chain of a coin type, checked to resolve back to it. */
export const reverse = Fn.view<[address: _, coinType: _, gateways: _]>()("reverseWithGateways", {
  inputs: [Abi.bytes, Abi.uint256, Abi.array(Abi.string)],
  outputs: { name: Abi.string, resolver: Abi.address, reverseResolver: Abi.address },
  errors,
});

/** A resolver's address record, for Ethereum. */
export const addr = Fn.view<[node: _]>()("addr", { inputs: [Abi.bytes32], outputs: Abi.address });

/**
 * A resolver's address record for the chain of a coin type (ENSIP-9): the address as that chain
 * writes it.
 */
export const addrOf = Fn.view<[node: _, coinType: _]>()("addr", {
  inputs: [Abi.bytes32, Abi.uint256],
  outputs: Abi.bytes,
});

/** A resolver's text record. */
export const text = Fn.view<[node: _, key: _]>()("text", {
  inputs: [Abi.bytes32, Abi.string],
  outputs: Abi.string,
});
