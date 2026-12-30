/**
 * Revert data that is no custom error: the two reverts Solidity raises itself, and data nothing
 * reads.
 */
import { Exit, Option, Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import { decodeParameters } from "../../abi/codec/parameters.ts";
import { string } from "../../abi/types/elementary.ts";
import { uint256 } from "../../abi/types/integers.ts";
import { plainly } from "../../internal/quoted.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Revert from "../Revert.ts";

/** `Error(string)` */
export const REASON = "0x08c379a0";
/** `Panic(uint256)` */
export const PANIC = "0x4e487b71";

/** The first four bytes of data, when it has four. */
export const selectorOf = (bytes: Uint8Array): Hex.Hex | undefined =>
  bytes.length < 4 ? undefined : Hex.fromBytes(bytes.subarray(0, 4));

/** Revert data nothing reads, named by its first four bytes. */
export const unknown = (data: Hex.Hex): Revert.Unknown => {
  const selector = Result.getOrUndefined(Result.map(bytesOf(data), selectorOf));
  return new Revert.Unknown({ selector: selector ?? "0x", data });
};

/** The revert a read ended with, as the node gave it. None for an answer and for any other failure. */
export const revertIn = (exit: Exit.Exit<unknown, unknown>): Revert.Unknown | undefined => {
  const error = Option.getOrUndefined(Exit.findErrorOption(exit)) as Revert.Unknown | undefined;
  return error?._tag === "RevertUnknown" ? error : undefined;
};

/** A `require` or a `revert` with a message, or a panic with its code, when the data is one. */
export const plain = (
  selector: Hex.Hex,
  body: Uint8Array,
): Revert.Reason | Revert.Panic | undefined => {
  if (selector === REASON) {
    const [message] = Result.getOrElse(decodeParameters([string], body), () => []);
    // whoever logs the failure shows it: the words are the contract's, and commands no terminal
    return typeof message === "string"
      ? new Revert.Reason({ message: plainly(message) })
      : undefined;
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
