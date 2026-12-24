/**
 * An operation as the services of ERC-4337 take it: entry point 0.6 has a form of its own, and
 * every later one has the form a program holds.
 */
import { Effect, Result, Struct } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import type * as Wire from "../../rpc/shapes/bundler/UserOperation.ts";
import type { EntryPoint } from "../EntryPoint.ts";
import type { Unsigned, UserOperation } from "../UserOperation.ts";
import { toV06 } from "./forms.ts";

/** What a bundler takes: an operation with a signature, be it one that only has its length. */
export const signed = (
  operation: UserOperation,
  { version }: EntryPoint,
): Effect.Effect<Wire.Any, AbiError> =>
  version === "0.6" ? Effect.fromResult(toV06(operation)) : Effect.succeed(operation);

/** What a paymaster service is shown: the same without a signature. */
export const unsigned = (
  operation: Unsigned,
  { version }: EntryPoint,
): Effect.Effect<Wire.Unsigned, AbiError> =>
  version === "0.6"
    ? Effect.fromResult(
        Result.map(toV06({ ...operation, signature: "0x" }), Struct.omit(["signature"])),
      )
    : Effect.succeed(operation);
