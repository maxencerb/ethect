/**
 * What a call reverts with when it is none of the errors its function
 * declares: a message, a panic, or data nothing reads.
 *
 * Each tag is the module's name, then the export's: `Revert.Unknown` is
 * `"RevertUnknown"`. No class is a Schema: `Err.schema(Revert.Panic)` is the
 * Schema of one.
 */
import { Data } from "effect";
import type * as Hex from "../primitives/Hex.ts";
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
    return `Panic ${code}: ${panics[this.code] ?? "a code Solidity does not define"}`;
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
    const said =
      this.data === "0x"
        ? "Reverted without data"
        : `Reverted with data no declared error matches: ${this.data}`;
    return this.cause === undefined ? said : `${said}. ${this.cause.message}`;
  }
}

export { RevertPanic as Panic, RevertReason as Reason, RevertUnknown as Unknown };

/** A revert that is not a declared error. */
export type Revert = RevertReason | RevertPanic | RevertUnknown;
