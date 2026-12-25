/**
 * A signature that says how to deploy its account (ERC-6492): the address to call, what to call it
 * with, and the signature the account takes once it is there, then `6492` sixteen times.
 */
import { Result } from "effect";
import { decodeParameters } from "../../abi/codec/parameters.ts";
import { address, bytes } from "../../abi/types/hex.ts";
import * as Hex from "../../primitives/Hex.ts";

const END = "6492".repeat(16);

export const saysHowToDeploy = (signature: Hex.Hex): boolean => signature.endsWith(END);

/** The signature of the account alone, or nothing when the bytes hold none. */
export const withoutDeployment = (signature: Hex.Hex): Hex.Hex | undefined => {
  const parts = Result.flatMap(
    Hex.toBytesResult(signature.slice(0, -END.length) as Hex.Hex),
    (encoded) => decodeParameters([address, bytes, bytes], encoded),
  );
  return Result.isSuccess(parts) ? (parts.success[2] as Hex.Hex) : undefined;
};
