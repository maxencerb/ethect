/**
 * Type-level assertions that need no test runner. The type checker is the runner, so the same
 * files are checked by every checker in `scripts/matrix.ts`. Nothing here ever executes.
 */

type IsAny<T> = 0 extends 1 & T ? true : false;

/** `true` when `A` and `B` are assignable to each other and neither is `any`. */
export type Same<A, B> =
  IsAny<A> extends true
    ? false
    : IsAny<B> extends true
      ? false
      : [A] extends [B]
        ? [B] extends [A]
          ? true
          : false
        : false;

/** Compiles only when `T` is `true`: `expectType<Same<typeof balance, bigint>>()`. */
export declare function expectType<T extends true>(...proof: T extends true ? [] : [never]): void;
