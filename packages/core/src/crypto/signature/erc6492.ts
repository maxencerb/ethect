/**
 * A signature that says how to deploy its account (ERC-6492): the address to call, what to call it
 * with, and the signature the account takes once it is there, then `6492` sixteen times.
 */
import { Result } from "effect";
import { decodeParameters } from "../../abi/codec/parameters.ts";
import { address, bytes } from "../../abi/types/hex.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import { padded, tail } from "./account.ts";

/** The last 32 bytes of such a signature: `6492` sixteen times. */
export const END = "6492".repeat(16);

export const saysHowToDeploy = (signature: Hex.Hex): boolean => signature.endsWith(END);

/** The three parts as the bytes of one signature. */
export const wrapped = (to: Address.Address, data: Hex.Hex, signature: Hex.Hex): Hex.Hex => {
  const call = tail(data);
  const after = (0x60 + call.length / 2).toString(16);
  return `0x${padded(to.slice(2))}${padded("60")}${padded(after)}${call}${tail(signature)}${END}`;
};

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
