/**
 * The signature of an account that is not deployed yet (ERC-6492). `isValidSignature` cannot be
 * asked of an address with no code: the signature says how to deploy the account, and who checks
 * it deploys it first, for the time of the check.
 */
import { Effect, Result } from "effect";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import { address, bytes } from "../../abi/types/hex.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { SmartAccount } from "../SmartAccount.ts";

/** The last 32 bytes of such a signature: `6492` sixteen times. */
const MAGIC: Hex.Hex = `0x${"6492".repeat(16)}`;

export const wrapped = (
  { factory, factoryData }: NonNullable<SmartAccount["deployment"]>,
  signature: Hex.Hex,
): Effect.Effect<Hex.Hex, AbiError> =>
  Effect.fromResult(
    Result.map(
      encodeParameters([address, bytes, bytes], [factory, factoryData, signature]),
      (encoded) => Hex.concat([Hex.fromBytes(encoded), MAGIC]),
      // no type here is one that fails with an error of its own
    ) as Result.Result<Hex.Hex, AbiError>,
  );
