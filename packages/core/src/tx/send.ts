import type { Effect } from "effect";
import type * as Call from "../call/Call.ts";
import type { Calls, Env, ErrorsOf } from "../internal/calls.ts";
import { todo } from "../internal/todo.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { Failure, SendOptions } from "./Tx.ts";

/** All of it: `plan`, then `submit` and `wait` for each signature. */
export const send: {
  <A, E>(
    call: Call.Call<A, E>,
    options?: SendOptions,
  ): Effect.Effect<Receipt.Receipt, Failure<E>, Env>;
  <const C extends Calls>(
    calls: C,
    options?: SendOptions,
  ): Effect.Effect<ReadonlyArray<Receipt.Receipt>, Failure<ErrorsOf<C>>, Env>;
} = () => todo("Tx.send");
