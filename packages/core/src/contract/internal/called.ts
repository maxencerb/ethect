/** Calldata, read back as the call of a function. */
import { Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import type { Failed } from "../../abi/codec/parameters.ts";
import { failed } from "../../internal/abiError.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Fn from "../Fn.ts";
import { decodeInput } from "./function.ts";
import { selectorOf } from "./revert.ts";

/** The function whose selector the calldata starts with, and the arguments that follow it. */
export const calledOf = (
  functions: ReadonlyArray<Fn.Any>,
  data: Hex.Hex,
): Result.Result<Fn.Called<Fn.Any>, Failed> =>
  Result.flatMap(bytesOf(data), (bytes) => {
    const selector = selectorOf(bytes);
    if (selector === undefined) {
      return failed(
        "InvalidData",
        `Expected calldata, a selector of 4 bytes and its arguments, got ${data}`,
      );
    }
    const fn = functions.find((fn) => fn.selector === selector);
    return fn === undefined
      ? failed(
          "NotFound",
          `${selector} is the selector of none of ${functions.map(({ signature }) => signature).join(", ")}`,
        )
      : Result.map(decodeInput(fn, bytes), (args) => ({ name: fn.name, fn, args }));
  });
