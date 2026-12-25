/** The revert data of an error: `decode` of `error.ts` the other way. */
import { Result } from "effect";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import { string } from "../../abi/types/elementary.ts";
import { uint256 } from "../../abi/types/integers.ts";
import { AbiError } from "../../errors/AbiError.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Revert from "../Revert.ts";
import { dataOf, madeFrom } from "./error.ts";
import * as Fields from "./fields.ts";
import { PANIC, REASON } from "./revert.ts";

/** The data of a plain revert. None for another error. */
const plain = (error: unknown): Result.Result<Hex.Hex, AbiError> | undefined => {
  if (error instanceof Revert.Unknown) return Result.succeed(error.data);
  const [selector, type, value] =
    error instanceof Revert.Reason
      ? ([REASON, string, error.message] as const)
      : error instanceof Revert.Panic
        ? // a code that is no whole number is left for the type to refuse
          ([
            PANIC,
            uint256,
            Number.isInteger(error.code) ? BigInt(error.code) : error.code,
          ] as const)
        : [];
  if (selector === undefined) return undefined;
  return Result.mapBoth(encodeParameters([type], [value]), {
    onSuccess: (body) => Hex.concat([selector, Hex.fromBytes(body)]),
    onFailure: (failure) => failure as AbiError,
  });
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
      Result.fail(
        new AbiError({
          message:
            "Not an error of a contract: no Err.make class built it. For a TxReverted, give its reason",
        }),
      )
    );
  }
  const { name, fields } = definition;
  return Result.mapError(dataOf(definition, error), (failure) =>
    Fields.refusedBy(name, fields, error, failure),
  );
};
