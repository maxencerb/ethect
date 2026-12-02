/**
 * What a call reverts with when it is none of the errors its function
 * declares: a message, a panic, or data nothing reads.
 *
 * Each tag is the module's name, then the export's: `Revert.Unknown` is
 * `"RevertUnknown"`. Each class is its Schema.
 */
import { Schema } from "effect";
import * as Hex from "../primitives/Hex.ts";

/** `Error(string)`: a `require` or `revert` with a message. */
class RevertReason extends Schema.TaggedError<RevertReason>()("RevertReason", {
  message: Schema.String,
}) {
  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(fields: { readonly message: string }, options?: Schema.MakeOptions) {
    super(fields, { ...options, disableChecks: true });
  }
}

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
class RevertPanic extends Schema.TaggedError<RevertPanic>()("RevertPanic", {
  code: Schema.Number,
}) {
  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(fields: { readonly code: number }, options?: Schema.MakeOptions) {
    super(fields, { ...options, disableChecks: true });
  }

  override get message(): string {
    const code = `0x${this.code.toString(16).padStart(2, "0")}`;
    return `Panic ${code}: ${panics[this.code] ?? "a code Solidity does not define"}`;
  }
}

/** Revert data no declared error matches. */
class RevertUnknown extends Schema.TaggedError<RevertUnknown>()("RevertUnknown", {
  /** The first four bytes of the data, or `"0x"` when there are fewer. */
  selector: Hex.schema,
  data: Hex.schema,
}) {
  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(
    fields: { readonly selector: Hex.Hex; readonly data: Hex.Hex },
    options?: Schema.MakeOptions,
  ) {
    super(fields, { ...options, disableChecks: true });
  }

  override get message(): string {
    return this.data === "0x"
      ? "Reverted without data"
      : `Reverted with data no declared error matches: ${this.data}`;
  }
}

export { RevertPanic as Panic, RevertReason as Reason, RevertUnknown as Unknown };

/** A revert that is not a declared error. */
export type Revert = RevertReason | RevertPanic | RevertUnknown;
