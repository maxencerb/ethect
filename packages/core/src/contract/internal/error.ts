/** What a custom error holds of its definition, and revert data read as one. */
import { type Effect, Predicate, Result } from "effect";
import type * as Call from "../../call/Call.ts";
import { bytesOf } from "../../abi/codec/hex.ts";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import type { RpcError } from "../../errors/RpcError.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import type { Transport } from "../../transport/service.ts";
import * as Revert from "../Revert.ts";
import { hold } from "./asked.ts";
import type { Any } from "./call.ts";
import * as Fields from "./fields.ts";
import { plain, selectorOf, unknown } from "./revert.ts";

/** The key under which an error class holds its definition. */
export const TypeId = "~@ethect/core/Err";

/**
 * The key under which an error class says how it is known when the node does not say it: a revert
 * with no data, of a contract that hides the reason of another. `Deploy.AlreadyDeployed` has one,
 * for the factory it goes through. A program that sends no such call ships nothing of it.
 */
export const Why = "~@ethect/core/Err/why";

/** A call that reverted with no data, and what it ran on. */
export interface Hidden {
  readonly from: Address.Address;
  readonly call: Call.Encoded;
  /** The calls run before it, which the block does not have. */
  readonly before: ReadonlyArray<Call.Encoded>;
  readonly block: BlockId.BlockId;
  /** The block it is mined in, when it does not revert on `block`: what changed since is there. */
  readonly mined?: bigint;
  readonly stateOverride: StateOverride.StateOverride | undefined;
}

/** What was hidden of a revert with no data. Nothing when it is not known. */
export interface Found {
  /** The error itself. */
  readonly reason?: object;
  /** The revert data of the contract behind. */
  readonly data?: Hex.Hex | undefined;
  /** What the node said, when the contract behind failed and did not revert. */
  readonly cause?: RpcError;
}

/** Finds what a call that reverted with no data hides. */
export type Explain = (hidden: Hidden) => Effect.Effect<Found, never, Transport>;

/** What an error is made of. */
export interface Definition {
  readonly name: string;
  /** `ERC20InsufficientBalance(address,uint256,uint256)` */
  readonly signature: string;
  /** The four bytes its revert data starts with. */
  readonly selector: Hex.Hex;
  readonly fields: Fields.Fields;
}

/** The definition of an error class. None for a class that `Err.make` did not build. */
export const definitionOf = (error: unknown): Definition | undefined =>
  Predicate.hasProperty(error, TypeId) ? (error[TypeId] as Definition) : undefined;

/**
 * A failure of the library, said to be of a call: its message names the call, and so does its
 * stack. The first call said is kept. The call is no field of the failure: it is neither listed
 * nor written. Two failures whose messages name different calls are not equal, as `Equal.equals`
 * compares the message of an error; a `Revert.Reason` and an `AbiError` have the message they
 * were made with, and are equal whatever the call.
 */
export const about = <E>(error: E, call: Any | undefined): E => {
  if (call !== undefined && Predicate.isObject(error)) {
    hold(error, call, definitionOf(error.constructor)?.fields.names.includes("stack") ?? false);
  }
  return error;
};

/**
 * Revert data as an instance of the first error whose selector it starts
 * with, or as a plain revert (a `Revert.Revert`). Data that starts with the
 * selector of an error and does not decode is data nothing reads.
 */
export const decode = (
  errors: ReadonlyArray<new (value: any) => unknown>,
  data: Hex.Hex,
): unknown => {
  const bytes = Result.getOrUndefined(bytesOf(data));
  const selector = bytes && selectorOf(bytes);
  if (bytes === undefined || selector === undefined) return unknown(data);
  const body = bytes.subarray(4);
  for (const error of errors) {
    const definition = definitionOf(error);
    if (definition?.selector !== selector) continue;
    return Result.match(Fields.decode(definition.fields, body), {
      onSuccess: (value) => new error(value),
      onFailure: () => unknown(data),
    });
  }
  return plain(selector, body) ?? unknown(data);
};

/**
 * A custom error as the revert data it is decoded from: its selector, then its fields. What
 * no `Err.make` class built has no data: it is a revert with none.
 */
export const asUnknown = (error: unknown): Revert.Unknown => {
  const definition = Predicate.isObject(error) ? definitionOf(error.constructor) : undefined;
  if (definition === undefined) return new Revert.Unknown({ selector: "0x", data: "0x" });
  const { names, types } = definition.fields;
  const values = names.map((name) => (error as { readonly [name: string]: unknown })[name]);
  const body = Result.getOrUndefined(encodeParameters(types, values));
  const data =
    body === undefined ? definition.selector : Hex.concat(definition.selector, Hex.fromBytes(body));
  return new Revert.Unknown({ selector: definition.selector, data });
};
