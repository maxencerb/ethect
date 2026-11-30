import { Result } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import * as Hex from "../../primitives/Hex.ts";

/** The bytes ABI data is, when its hex is whole bytes. */
export const bytesOf = (data: Hex.Hex): Result.Result<Uint8Array, AbiError> =>
  data.length % 2 === 0
    ? Result.mapError(Hex.toBytesResult(data), ({ message }) => new AbiError({ message }))
    : Result.fail(new AbiError({ message: `Expected whole bytes of hex, got ${data}` }));
