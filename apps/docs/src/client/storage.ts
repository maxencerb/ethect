/**
 * The page's `localStorage`, which the browser may refuse: reading the property throws in some
 * private windows and when site data is blocked. Each access fails with a `StorageError` then,
 * for the caller to decide what a choice that cannot be remembered means.
 */
import { Data, Effect, Option } from "effect";

export class StorageError extends Data.TaggedError("StorageError")<{
  readonly cause: unknown;
}> {}

/** The value saved under `key`, if any. */
export const get = (key: string): Effect.Effect<Option.Option<string>, StorageError> =>
  Effect.try({
    try: () => Option.fromNullishOr(localStorage.getItem(key)),
    catch: (cause) => new StorageError({ cause }),
  });

/** Saves `value` under `key`. */
export const set = (key: string, value: string): Effect.Effect<void, StorageError> =>
  Effect.try({
    try: () => localStorage.setItem(key, value),
    catch: (cause) => new StorageError({ cause }),
  });
