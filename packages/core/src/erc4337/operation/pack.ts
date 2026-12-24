/** `PackedUserOperation`: how an operation is written for an entry point from 0.7. */
import { Effect } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import type { Packed, UserOperation } from "../UserOperation.ts";
import { fromPacked, toPacked } from "./forms.ts";

/**
 * An operation as an entry point from 0.7 takes it: for a contract that is given one, such as a
 * paymaster that says what it signs. A gas limit or a fee past 16 bytes is an `AbiError`.
 */
export const pack = (operation: UserOperation): Effect.Effect<Packed, AbiError> =>
  Effect.fromResult(toPacked(operation));

/** The operation a packed one is. Bytes too short to hold what they should are an `AbiError`. */
export const unpack = (packed: Packed): Effect.Effect<UserOperation, AbiError> =>
  Effect.fromResult(fromPacked(packed));
