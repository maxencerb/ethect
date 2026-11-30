/**
 * The Universal Resolver: one contract that finds the resolver of a name and
 * asks it, and the functions of a resolver it is asked with.
 */
import * as Abi from "../abi/Abi.ts";
import * as Err from "../contract/Err.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";
import type * as Address from "../primitives/Address.ts";

/** The Universal Resolver on mainnet, created at block 23,085,558. */
export const mainnet = "0xeeeeeeee14d718c2b47d9923deab1335e144eeee" as Address.Address;

/**
 * Passed as the gateways of a lookup: it tells the Universal Resolver that the
 * client answers a batch of offchain lookups itself, by asking each gateway.
 * Without it, the batch is sent to a server the Universal Resolver names.
 */
export const LOCAL_BATCH = "x-batch-gateway:true";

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

/** A gateway of an offchain lookup answered with an HTTP error. */
export class HttpError extends Err.make("HttpError", {
  status: Abi.uint16,
  message: Abi.string,
}) {}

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

/** The primary name of an address on the chain of a coin type, checked to resolve back to it. */
export const reverse = Fn.view<[address: _, coinType: _, gateways: _]>()("reverseWithGateways", {
  inputs: [Abi.bytes, Abi.uint256, Abi.array(Abi.string)],
  outputs: { name: Abi.string, resolver: Abi.address, reverseResolver: Abi.address },
  errors,
});

/** A resolver's address record, for Ethereum. */
export const addr = Fn.view<[node: _]>()("addr", { inputs: [Abi.bytes32], output: Abi.address });

/** A resolver's address record for the chain of a coin type (ENSIP-9): the address as that chain writes it. */
export const addrOf = Fn.view<[node: _, coinType: _]>()("addr", {
  inputs: [Abi.bytes32, Abi.uint256],
  output: Abi.bytes,
});

/** A resolver's text record. */
export const text = Fn.view<[node: _, key: _]>()("text", {
  inputs: [Abi.bytes32, Abi.string],
  output: Abi.string,
});
