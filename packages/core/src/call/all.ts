import type { Effect, Result } from "effect";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { ErrorsOf, Results } from "../internal/calls.ts";
import { todo } from "../internal/todo.ts";
import type * as Transport from "../transport/service.ts";
import type { Error, ReadOptions, View } from "./Call.ts";

/** Reads several calls together, at one block: a tuple or a record of them. */
export const all: {
  /** `mode: "result"`: each call has its own outcome, and one that reverts fails nothing. */
  <const C extends ReadonlyArray<View<any, any>>>(
    calls: C,
    options: ReadOptions & { readonly mode: "result" },
  ): Effect.Effect<
    {
      readonly [I in keyof C]: C[I] extends View<infer A, infer E>
        ? Result.Result<A, E | Revert.Revert | AbiError>
        : never;
    },
    Transport.Error,
    Transport.Transport
  >;
  <const C extends ReadonlyArray<View<any, any>>>(
    calls: C,
    options?: ReadOptions,
  ): Effect.Effect<Results<C>, ErrorsOf<C> | Error, Transport.Transport>;
  <const C extends Readonly<Record<string, View<any, any>>>>(
    calls: C,
    options?: ReadOptions,
  ): Effect.Effect<
    { readonly [K in keyof C]: C[K] extends View<infer A, any> ? A : never },
    (C[keyof C] extends View<any, infer E> ? E : never) | Error,
    Transport.Transport
  >;
} = () => todo("Call.all");
