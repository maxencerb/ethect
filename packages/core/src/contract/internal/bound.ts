/**
 * What makes data a call: the data of a function, put at an address. A call of a function that
 * only reads is an effect: run, it asks the reader the program was given. Any other is data to
 * send, with a `pipe`. Nothing here knows how a call is read: that is the reader's, found in
 * the context of whoever runs the call.
 */
import { Context, type Effect, Effectable, Formatter, Pipeable } from "effect";
import { Reader } from "../../call/Reader.ts";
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
 * A value as Effect prints one, and as `JSON.stringify` takes it: a bigint is written as text,
 * `7n`, in arrays and plain objects too.
 */
const printable = (value: unknown): unknown => {
  if (typeof value === "bigint") return `${value}n`;
  if (Array.isArray(value)) return value.map(printable);
  if (typeof value === "object" && value !== null) {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      return Object.fromEntries(Object.entries(value).map(([key, at]) => [key, printable(at)]));
    }
  }
  return value;
};

/**
 * What a call is, printed: where it goes, and the function called with its arguments, or the
 * raw bytes. A write says the ether it sends, when it sends some.
 */
const printed = (id: string, call: Bound): Record<string, unknown> =>
  typeof call.data === "string"
    ? { _id: id, to: call.to, data: call.data }
    : {
        _id: id,
        to: call.to,
        function: call.data.fn.name,
        args: printable(call.data.args),
        ...(call.value !== undefined && { value: printable(call.value) }),
      };

/** A call that reads: an effect, which asks the reader of whoever runs it. */
const reading = Object.assign(
  Effectable.Prototype<Effect.Effect<any, any, any>>({
    label: "Call.Read",
    evaluate(fiber) {
      const reader = Context.getOrUndefined(fiber.context, Reader);
      // With none, the service itself is run: Effect dies as it does for any missing service.
      return reader === undefined ? Reader : reader.read(this as never);
    },
  }),
  {
    // `toString` and `util.inspect` of an effect print what this gives
    toJSON(this: Bound) {
      return printed(typeof this.data === "string" ? "Call.Raw" : "Call.Read", this);
    },
  },
);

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
  toJSON(this: Bound) {
    return printed("Call.Write", this);
  },
  toString(this: Bound) {
    return Formatter.format(printed("Call.Write", this), { space: 2 });
  },
  // what node's `util.inspect` prints, as Effect's `Inspectable.NodeInspectSymbol` is
  [Symbol.for("nodejs.util.inspect.custom")](this: Bound) {
    return printed("Call.Write", this);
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
