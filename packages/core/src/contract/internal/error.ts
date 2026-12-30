/** What a custom error holds of its definition, and revert data read as one. */
import { type Effect, Predicate, Result } from "effect";
import type * as Call from "../../call/Call.ts";
import { bytesOf } from "../../abi/codec/hex.ts";
import type { Failed } from "../../abi/codec/parameters.ts";
import { AbiError } from "../../errors/AbiError.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as BlockOverride from "../../rpc/shapes/execution/BlockOverride.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type { Known } from "../../tx/declared.ts";
import type { Unsure } from "../../tx/errors.ts";
import * as Revert from "../Revert.ts";
import { amongCalls, callsBeside, hold } from "./failedCall.ts";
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
  readonly stateOverride: StateOverride.StateOverride | undefined;
  readonly blockOverride: BlockOverride.BlockOverride | undefined;
  /** For a transaction: the block it is mined in, which is the one after `block`. */
  readonly mined?: {
    readonly number: bigint;
    /** Runs it again as it was run, before its block and after it, with this state on top. */
    readonly again: (
      state: StateOverride.StateOverride,
    ) => Effect.Effect<Pick<Known, "data" | "unsure" | "cause">, never, Transport>;
  };
}

/** What was hidden of a revert with no data. Nothing when it is not known. */
export interface Found {
  /** The error itself. */
  readonly reason?: object;
  /** The revert data of the contract behind. */
  readonly data?: Hex.Hex | undefined;
  /** Why that data is likely and not certain, or why there is none. */
  readonly unsure?: Unsure;
  /** What the node said, when the contract behind failed and did not revert. */
  readonly cause?: Error;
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
 * A revert a reader gave, read with the errors of its function. One nothing reads keeps its
 * `cause` and the multicall it came from, and is a new one all the same: each reader says of which
 * call its own is.
 */
export const read = (
  errors: ReadonlyArray<new (value: any) => unknown>,
  revert: Revert.Unknown,
): unknown => {
  const error = decode(errors, revert.data);
  if (!(error instanceof Revert.Unknown)) return error;
  const { selector, data } = error;
  const { cause } = revert;
  const mine = cause === undefined ? error : new Revert.Unknown({ selector, data, cause });
  return amongCalls(mine, callsBeside(revert));
};

/**
 * A custom error as the revert data it is decoded from: its selector, then its fields. A field
 * named `_tag` is refused: the tag took its place, and its value is lost.
 */
export const dataOf = (
  { name, selector, fields }: Definition,
  error: unknown,
): Result.Result<Hex.Hex, Failed> => {
  if (fields.names.includes("_tag")) {
    const message = `${name}: the value of its field _tag is not kept: the tag is its name`;
    return Result.fail(new AbiError({ message }));
  }
  return Result.map(Fields.encode(fields, error), (body) =>
    Hex.concat([selector, Hex.fromBytes(body)]),
  );
};

/** The definition an error was made from. None for what no `Err.make` class built. */
export const madeFrom = (error: unknown): Definition | undefined =>
  Predicate.isObject(error) ? definitionOf(error.constructor) : undefined;

/**
 * A custom error as a revert nothing reads: its selector and its data. What no `Err.make` class
 * built has no data, and one whose fields do not encode has its selector alone.
 */
export const asUnknown = (error: unknown): Revert.Unknown => {
  const definition = madeFrom(error);
  if (definition === undefined) return new Revert.Unknown({ selector: "0x", data: "0x" });
  const { selector } = definition;
  const data = Result.getOrElse(dataOf(definition, error), () => selector);
  return new Revert.Unknown({ selector, data });
};
