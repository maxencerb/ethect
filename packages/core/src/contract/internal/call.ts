/** A call as plain data: how it is encoded, and what the bytes it returned hold. */
import { identity, Result } from "effect";
import type * as Call from "../../call/Call.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { decodeOutput, encodeInput } from "./function.ts";

// `Call.TypeId`, said again: what builds a call is loaded before `Call` is.
export const TypeId: typeof Call.TypeId = "~@ethect/core/Call";

/** What a call says of its types, to the type checker alone: it fits a call of any types. */
export const variance: Call.Call<never, never>[typeof TypeId] = { _A: identity, _E: identity };

/** The call as a transaction carries it. A raw call is its bytes as they are. */
export const encode = (call: Call.Call<any, any>): Result.Result<Call.Encoded, AbiError> =>
  Result.map(
    call.fn === undefined ? Result.succeed(call.data ?? "0x") : encodeInput(call.fn, call.args),
    (data) => ({ to: call.to, data, value: call.value }),
  );

/** What the bytes a call returned hold: the result of its function, or the bytes for a raw call. */
export const resultOf = (
  call: Call.Call<any, any>,
  data: Hex.Hex,
): Result.Result<unknown, AbiError> =>
  call.fn === undefined ? Result.succeed(data) : decodeOutput(call.fn, data, call.to);
