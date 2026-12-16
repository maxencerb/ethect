/**
 * What makes data a call: the data of a function, put at an address. A call of a function that
 * only reads is an effect: run, it asks the reader the program was given. Any other is data to
 * send, with a `pipe`. Nothing here knows how a call is read: that is the reader's, found in
 * the context of whoever runs the call.
 */
import { type Effect, Effectable, Exit, Pipeable } from "effect";
import type * as Call from "../../call/Call.ts";
import { READER } from "../../call/key.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Fn from "../Fn.ts";

/** What a call is made of: an address, the data of a function or raw bytes, and ether. */
interface Bound {
  to: Address.Address;
  data: Fn.Data<any, any, any, any> | Hex.Hex;
  value: bigint | undefined;
}

/**
 * What Effect dies with when a service is missing, with Effect's own message. The types of a
 * call ask for the reader: only a program that silenced them gets here.
 */
const missing = (): Error =>
  Object.assign(new Error(`Service not found: ${READER}`), { key: READER });

/** A call that reads: an effect, which asks the reader of whoever runs it. */
const reading = Effectable.Prototype<Effect.Effect<any, any, any>>({
  label: "Call.Read",
  evaluate(fiber) {
    // Looked up by its key, so that no service is imported here. `mapUnsafe` is a member of
    // `Context` that Effect 4.2.1 declares stable: a test of `Call` checks that it still is.
    const reader: Call.Reader | undefined = fiber.context.mapUnsafe.get(READER);
    return reader === undefined ? Exit.die(missing()) : reader.read(this as never);
  },
});

/** A call that reads, at an address. */
export const Read = function (this: Bound, to: Address.Address, data: Bound["data"]) {
  this.to = to;
  this.data = data;
} as unknown as new (to: Address.Address | undefined, data: Bound["data"]) => Bound;
Read.prototype = reading;

/** A call to send, at an address: data, with a `pipe`. */
export const Write = function (
  this: Bound,
  to: Address.Address,
  data: Fn.Data<any, any, any, any>,
  value: bigint | undefined,
) {
  this.to = to;
  this.data = data;
  this.value = value;
} as unknown as new (
  to: Address.Address,
  data: Fn.Data<any, any, any, any>,
  value: bigint | undefined,
) => Bound;
Write.prototype = {
  pipe() {
    return Pipeable.pipeArguments(this, arguments);
  },
};

/** Whether a function only reads: its calls are read, any other is sent. */
export const reads = (fn: Fn.Any): boolean => fn.mutability === "view" || fn.mutability === "pure";

/** The call of a function with these arguments, at an address. */
export const at = (to: Address.Address, data: Fn.Data<any, any, any, any>): Bound =>
  reads(data.fn) ? new Read(to, data) : new Write(to, data, undefined);

interface Held {
  fn: Fn.Any;
  args: ReadonlyArray<unknown>;
}

/** The data of a function: the function and its arguments, and `at`, which puts it at an address. */
export const Data = function (this: Held, fn: Fn.Any, args: ReadonlyArray<unknown>) {
  this.fn = fn;
  this.args = args;
} as unknown as new (fn: Fn.Any, args: ReadonlyArray<unknown>) => Fn.Data<any, any, any, any>;
Data.prototype = {
  at(this: Fn.Data<any, any, any, any>, to: Address.Address) {
    return at(to, this);
  },
};
