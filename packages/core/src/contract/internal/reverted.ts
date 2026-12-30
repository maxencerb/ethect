/** The revert data of an error: `decode` of `error.ts` the other way. */
import { Result } from "effect";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import type { Type } from "../../abi/Type.ts";
import { string } from "../../abi/types/elementary.ts";
import { uint256 } from "../../abi/types/integers.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { failed } from "../../internal/abiError.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Revert from "../Revert.ts";
import { dataOf, madeFrom } from "./error.ts";
import * as Fields from "./fields.ts";
import { PANIC, REASON } from "./revert.ts";

/** The data of a revert that Solidity raises itself: its selector, and the one value it holds. */
const raised = (selector: Hex.Hex, type: Type<any>, value: unknown) =>
  Result.mapBoth(encodeParameters([type], [value]), {
    onSuccess: (body) => Hex.concat([selector, Hex.fromBytes(body)]),
    onFailure: (failure) => failure as AbiError,
  });

/** The data of a plain revert. None for another error. */
const plain = (error: unknown): Result.Result<Hex.Hex, AbiError> | undefined => {
  if (error instanceof Revert.Unknown) return Result.succeed(error.data);
  if (error instanceof Revert.Reason) return raised(REASON, string, error.message);
  if (!(error instanceof Revert.Panic)) return undefined;
  // a code that is no whole number is left for the type to refuse
  return raised(PANIC, uint256, Number.isInteger(error.code) ? BigInt(error.code) : error.code);
};

/**
 * An error as the revert data it is decoded from: the selector of a custom error and its fields,
 * or the data of a plain revert. It fails for any other error, and for a value its type refuses.
 */
export const encode = (error: unknown): Result.Result<Hex.Hex, AbiError> => {
  const definition = madeFrom(error);
  if (definition === undefined) {
    return (
      plain(error) ??
      failed(
        "InvalidValue",
        "Not an error of a contract: no Err.make class built it. For a TxReverted, give its reason",
      )
    );
  }
  const { name, fields } = definition;
  return Result.mapError(dataOf(definition, error), (failure) =>
    Fields.refusedBy(name, fields, error, failure),
  );
};
