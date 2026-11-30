/** The calls a function builds: plain data, and for a function that only reads, the effect of reading it. */
import { Effectable } from "effect";
import type * as Call from "../../call/Call.ts";
import { read } from "../../call/read.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Transport from "../../transport/service.ts";
import type * as Fn from "../Fn.ts";
import { TypeId, variance } from "./call.ts";

/** A call of a view or pure function. Running it reads it: `Call.read(this)`. */
class View
  extends Effectable.Class<unknown, unknown, Transport.Transport>
  implements Call.Call<unknown, unknown>
{
  readonly [TypeId] = variance;
  readonly fn: Fn.Any;
  readonly to: Address.Address;
  readonly args: ReadonlyArray<unknown>;
  // a function that only reads takes no ether
  readonly value = 0n;

  constructor(fn: Fn.Any, to: Address.Address, args: ReadonlyArray<unknown>) {
    super();
    this.fn = fn;
    this.to = to;
    this.args = args;
  }

  asEffect() {
    return read(this as never);
  }
}

/** A call of `fn` at `to`. Nothing is encoded: the arguments are kept as they are given. */
export const callOf = (
  fn: Fn.Any,
  to: Address.Address,
  args: ReadonlyArray<unknown>,
  value: bigint,
): Call.Call<unknown, unknown> =>
  fn.mutability === "view" || fn.mutability === "pure"
    ? new View(fn, to, args)
    : { [TypeId]: variance, fn, to, args, value };
