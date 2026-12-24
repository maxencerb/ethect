/** What a custom error holds of its definition, and revert data read as one. */
import { Predicate, Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Revert from "../Revert.ts";
import { asFrame, callOf, Key } from "./asked.ts";
import type { Any } from "./call.ts";
import * as Fields from "./fields.ts";
import { plain, selectorOf, unknown } from "./revert.ts";

/** The key under which an error class holds its definition. */
export const TypeId = "~@ethect/core/Err";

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
 * stack, in place of the frames of the library, which are the same whichever call failed. The
 * first call said is kept. Neither is a field of the failure: it is written and compared
 * without them.
 */
export const about = <E>(error: E, call: Any | undefined): E => {
  if (call === undefined || !Predicate.isObject(error) || callOf(error) !== undefined) return error;
  const hidden = (key: string, value: unknown) =>
    // a class of the program's own may freeze its instances: nothing is thrown then
    Reflect.defineProperty(error, key, { value, configurable: true, writable: true });
  hidden(Key, call);
  // a field of a custom error may be named `stack`
  if (!definitionOf(error.constructor)?.fields.names.includes("stack")) {
    const { _tag, message } = error as { readonly _tag?: string; readonly message?: string };
    hidden("stack", `${_tag}: ${message}\n${asFrame(call)}`);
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
