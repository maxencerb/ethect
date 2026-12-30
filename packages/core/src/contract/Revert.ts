/**
 * What a call reverts with when it is none of the errors its function
 * declares: a message, a panic, or data nothing reads.
 *
 * Each tag is the module's name, then the export's: `Revert.Unknown` is
 * `"RevertUnknown"`. No class is a Schema: `Err.schema(Revert.Panic)` is the
 * Schema of one.
 *
 * The revert of a read says which read it was, and what to look at when the contract gave nothing:
 * `symbol() at 0x… reverted without data: there may be no such function there`. Of a read among
 * others in a multicall, it says that they may have had the gas.
 * `Call.callOf` gives it as data. A `Revert.Reason` keeps the contract's own words, with
 * what a terminal would obey written as its code: `<U+001B>`.
 */
import { Data } from "effect";
import type * as Hex from "../primitives/Hex.ts";
import { hint, said, unread } from "./internal/failedCall.ts";
import type { Error } from "../transport/service.ts";

/** `Error(string)`: a `require` or `revert` with a message. */
class RevertReason extends Data.TaggedError("RevertReason")<{ readonly message: string }> {}

/** What each panic code means, as Solidity defines them. */
const panics: { readonly [code: number]: string } = {
  0x00: "a panic the compiler inserted",
  0x01: "an assertion failed",
  0x11: "an arithmetic operation overflowed or underflowed",
  0x12: "a division or a modulo by zero",
  0x21: "a value is not a member of its enum",
  0x22: "a storage byte array is incorrectly encoded",
  0x31: "pop() on an empty array",
  0x32: "an index is out of bounds",
  0x41: "too much memory was allocated",
  0x51: "a call to a function variable that was never set",
};

/** `Panic(uint256)`: an assertion, an overflow, a division by zero. */
class RevertPanic extends Data.TaggedError("RevertPanic")<{ readonly code: number }> {
  override get message(): string {
    const code = `0x${this.code.toString(16).padStart(2, "0")}`;
    const panic = `Panic ${code}: ${panics[this.code] ?? "a code Solidity does not define"}`;
    return said(this, panic);
  }
}

/** Revert data no declared error matches. */
class RevertUnknown extends Data.TaggedError("RevertUnknown")<{
  /** The first four bytes of the data, or `"0x"` when there are fewer. */
  readonly selector: Hex.Hex;
  readonly data: Hex.Hex;
  /** Of a contract that asked for an offchain lookup (`Call.ccipRead`): why it has no answer. */
  readonly cause?: Error;
}> {
  override get message(): string {
    const { cause, data } = this;
    const how = unread(data);
    const reverted = said(this, `Reverted ${how}`, ` ${how}`);
    if (cause !== undefined) return `${reverted}. ${cause.message}`;
    return data === "0x" ? `${reverted}${hint(this)}` : reverted;
  }
}

export { RevertPanic as Panic, RevertReason as Reason, RevertUnknown as Unknown };

/** A revert that is not a declared error. */
export type Revert = RevertReason | RevertPanic | RevertUnknown;
