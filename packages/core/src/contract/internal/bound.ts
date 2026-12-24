/**
 * What makes data a call: the data of a function, put at an address. A call of a function that
 * only reads is an effect: run, it asks the reader the program was given. Any other is data to
 * send, with a `pipe`. Nothing here knows how a call is read: that is the reader's, found in
 * the context of whoever runs the call.
 */
import { Context, type Effect, Effectable, Exit } from "effect";
import type * as Call from "../../call/Call.ts";
import { READER } from "../../call/key.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Fn from "../Fn.ts";

/** What a call is made of: an address, the data of a function or raw bytes, and ether. */
interface Bound {
  to: Address.Address | undefined;
  data: Fn.Data<any, any, any, any> | Hex.Hex;
  value: bigint | undefined;
}

/**
 * What a call is, printed, as JSON, by `toString`, by node and in a log: where it goes, and the
 * function called with its arguments, or the raw bytes. A write that sends ether says how much:
 * with none, or `0n`, it says no value.
 */
function toJSON(this: Bound) {
  const { to, data, value } = this;
  return typeof data === "string"
    ? { to, data }
    : {
        to,
        function: data.fn.name,
        args: data.args,
        ...(value && { value }),
        ...(data.suffix && { suffix: data.suffix }),
      };
}

/** The reader, as `Context.getOrUndefined` looks a service up: by its key alone. */
const reader = { key: READER } as unknown as Context.Key<Call.Reader, Call.Reader>;

/** A call that reads: an effect, which asks the reader of whoever runs it. */
const reading = Object.assign(
  Effectable.Prototype<Effect.Effect<any, any, any>>({
    label: "Call.Read",
    evaluate(fiber) {
      // Looked up by its key, so that a definition imports no service: one that encodes ships
      // none. A test of `Call` checks that Effect still finds a service by its key alone.
      const found = Context.getOrUndefined(fiber.context, reader);
      if (found !== undefined) return found.read(this as never);
      // With none, a program dies with Effect's message and key for a missing service. It is
      // not Effect's error, which only the tag gives: `Context.isServiceNotFoundError` is false.
      return Exit.die(Object.assign(new Error(`Service not found: ${READER}`), { key: READER }));
    },
  }),
  // `toString` and `util.inspect` of an effect print what this gives
  { toJSON },
);

/** A call that reads, at an address. */
export const Read = function (this: Bound, to: Address.Address, data: Bound["data"]) {
  this.to = to;
  this.data = data;
} as unknown as new (to: Address.Address | undefined, data: Bound["data"]) => Bound;
Read.prototype = reading;

/** A call to send, at an address, or at none for a deployment: data, with a `pipe`. */
export const Write = function (
  this: Bound,
  to: Address.Address | undefined,
  data: Fn.Data<any, any, any, any>,
  value: bigint | undefined,
) {
  this.to = to;
  this.data = data;
  this.value = value;
} as unknown as new (
  to: Address.Address | undefined,
  data: Fn.Data<any, any, any, any>,
  value: bigint | undefined,
) => Bound;
/** What a write takes of a read: functions of `this`, which a write is as well. */
interface Shared {
  pipe: unknown;
  toString: unknown;
}

// A write is no effect, but prints as one: its `pipe` and `toString` are the read's, Effect's
// own, and node prints what `toJSON` gives, under Effect's `Inspectable.NodeInspectSymbol`.
Write.prototype = {
  pipe: (reading as Shared).pipe,
  toJSON,
  toString: (reading as Shared).toString,
  [Symbol.for("nodejs.util.inspect.custom")]: toJSON,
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

/**
 * The data of a function: the function and its arguments, and `at`, which puts it at an address.
 */
export const Data = function (this: Held, fn: Fn.Any, args: ReadonlyArray<unknown>) {
  this.fn = fn;
  this.args = args;
} as unknown as new (fn: Fn.Any, args: ReadonlyArray<unknown>) => Fn.Data<any, any, any, any>;
Data.prototype = {
  at(this: Fn.Data<any, any, any, any>, to: Address.Address) {
    return at(to, this);
  },
};
