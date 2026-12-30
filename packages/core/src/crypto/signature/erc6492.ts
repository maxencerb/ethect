/**
 * A signature that says how to deploy its account (ERC-6492): the address to call, what to call it
 * with, and the signature the account takes once it is there, then `6492` sixteen times.
 */
import { Result } from "effect";
import { decodeParameters } from "../../abi/codec/parameters.ts";
import { address, bytes } from "../../abi/types/hex.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";

const END = "6492".repeat(16);

export const saysHowToDeploy = (signature: Hex.Hex): boolean => signature.endsWith(END);

/** The three parts of the bytes, or nothing when they hold none. */
export const takenApart = (
  signature: Hex.Hex,
): { factory: Address.Address; factoryData: Hex.Hex; signature: Hex.Hex } | undefined => {
  const parts = Result.flatMap(
    Hex.toBytesResult(signature.slice(0, -END.length) as Hex.Hex),
    (encoded) => decodeParameters([address, bytes, bytes], encoded),
  );
  if (Result.isFailure(parts)) return undefined;
  const [factory, factoryData, own] = parts.success as [Address.Address, Hex.Hex, Hex.Hex];
  return { factory, factoryData, signature: own };
};
