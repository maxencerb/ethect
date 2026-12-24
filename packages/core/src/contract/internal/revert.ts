/** Revert data that is no custom error: the two reverts Solidity raises itself, and data nothing reads. */
import { Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import { decodeParameters, encodeParameters } from "../../abi/codec/parameters.ts";
import { string } from "../../abi/types/elementary.ts";
import { uint256 } from "../../abi/types/integers.ts";
import { AbiError } from "../../errors/AbiError.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Revert from "../Revert.ts";

/** `Error(string)` */
const REASON = "0x08c379a0";
/** `Panic(uint256)` */
const PANIC = "0x4e487b71";

/** The first four bytes of data, when it has four. */
export const selectorOf = (bytes: Uint8Array): Hex.Hex | undefined =>
  bytes.length < 4 ? undefined : Hex.fromBytes(bytes.subarray(0, 4));

/** Revert data nothing reads, named by its first four bytes. */
export const unknown = (data: Hex.Hex): Revert.Unknown => {
  const selector = Result.getOrUndefined(Result.map(bytesOf(data), selectorOf));
  return new Revert.Unknown({ selector: selector ?? "0x", data });
};

/** A `require` or a `revert` with a message, or a panic with its code, when the data is one. */
export const plain = (
  selector: Hex.Hex,
  body: Uint8Array,
): Revert.Reason | Revert.Panic | undefined => {
  if (selector === REASON) {
    const [message] = Result.getOrElse(decodeParameters([string], body), () => []);
    return typeof message === "string" ? new Revert.Reason({ message }) : undefined;
  }
  if (selector === PANIC) {
    const [code] = Result.getOrElse(decodeParameters([uint256], body), () => []);
    // a code Solidity raises is small: one that does not fit a number is no panic
    return typeof code === "bigint" && code <= BigInt(Number.MAX_SAFE_INTEGER)
      ? new Revert.Panic({ code: Number(code) })
      : undefined;
  }
  return undefined;
};

/** The data of a plain revert: `plain` and {@link unknown} the other way. None for another error. */
export const encodePlain = (error: unknown): Result.Result<Hex.Hex, AbiError> | undefined => {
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
    onSuccess: (body) => Hex.concat(selector, Hex.fromBytes(body)),
    onFailure: (failure) => failure as AbiError,
  });
};
