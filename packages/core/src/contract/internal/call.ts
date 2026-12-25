/**
 * A call as plain data: how it is encoded, what the bytes it returned hold, and what it reverts
 * with.
 */
import { Result } from "effect";
import type { Failed } from "../../abi/codec/parameters.ts";
import type * as Call from "../../call/Call.ts";
import { AbiError } from "../../errors/AbiError.ts";
import { typed } from "../../internal/quoted.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Err from "../Err.ts";
import type * as Fn from "../Fn.ts";
import { decodeOutput, encodeData, TypeId } from "./function.ts";

/** What any call is made of, whatever it gives: its address, its data, its value. */
export interface Any {
  readonly to?: Address.Address | undefined;
  readonly data?: Fn.Data<any, any, any, any> | Hex.Hex | undefined;
  readonly value?: bigint | undefined;
}

/** The data of a function, when the call has one: raw bytes and ether alone have none. */
const ofFunction = (call: Any): Fn.Data<any, any, any, any> | undefined =>
  typeof call.data === "object" ? call.data : undefined;

/**
 * The call as a transaction carries it. Raw bytes are as they are, and whole: a wallet reads
 * `0x123` as `0x0123`, and its user would send bytes that nobody wrote.
 */
export const encode = (call: Any): Result.Result<Call.Encoded, Failed> => {
  const data = ofFunction(call);
  return Result.flatMap(
    data === undefined
      ? Result.succeed((call.data as Hex.Hex | undefined) ?? "0x")
      : encodeData(data),
    (bytes): Result.Result<Call.Encoded, Failed> =>
      bytes.length % 2 === 0
        ? Result.succeed({ to: call.to, data: bytes, value: call.value ?? 0n })
        : Result.fail(
            new AbiError({
              message: `Expected data with two hex digits for each byte, got ${typed(bytes)}`,
            }),
          ),
  );
};

/** What the bytes a call returned hold: the result of its function, or the bytes for raw data. */
export const resultOf = (call: Any, data: Hex.Hex): Result.Result<unknown, Failed> => {
  const of = ofFunction(call);
  return of === undefined ? Result.succeed(data) : decodeOutput(of.fn, data, call.to);
};

/** The custom errors a call can revert with: those its function declares. */
export const errorsOf = (call: Any): ReadonlyArray<Err.Any> =>
  ofFunction(call)?.fn[TypeId].errors ?? [];
