/** What a custom error holds of its definition, and revert data read as one. */
import { Predicate, Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import { AbiError } from "../../errors/AbiError.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Revert from "../Revert.ts";
import * as Fields from "./fields.ts";
import { encodePlain, plain, selectorOf, unknown } from "./revert.ts";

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
 * An error as the revert data it is decoded from: the selector of a custom error and its fields,
 * or the data of a plain revert. It fails for any other error, and for a value its type refuses.
 */
export const encode = (error: unknown): Result.Result<Hex.Hex, AbiError> => {
  const definition = Predicate.isObject(error) ? definitionOf(error.constructor) : undefined;
  if (definition === undefined) {
    return (
      encodePlain(error) ??
      Result.fail(
        new AbiError({ message: "Not an error of a contract: no Err.make class built it" }),
      )
    );
  }
  const { name, selector, fields } = definition;
  if (fields.names.includes("_tag")) {
    const message = `${name}: the value of its field _tag is not kept: the tag is its name`;
    return Result.fail(new AbiError({ message }));
  }
  return Result.mapBoth(Fields.encode(fields, error), {
    onSuccess: (body) => Hex.concat(selector, Hex.fromBytes(body)),
    onFailure: (failure) => Fields.refusedBy(name, failure),
  });
};

/**
 * A custom error as a revert nothing reads: its selector and its data. What no `Err.make` class
 * built has no data, and one whose fields do not encode has its selector alone.
 */
export const asUnknown = (error: unknown): Revert.Unknown =>
  unknown(
    Result.getOrElse(
      encode(error),
      () => definitionOf((error as object | undefined)?.constructor)?.selector ?? "0x",
    ),
  );
