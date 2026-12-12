import type { Call } from "../call/Call.ts";

/** Several calls, whatever they return. */
export type Calls = ReadonlyArray<Call<any, any, any>>;

/** What sending takes: one call, or several. */
export type Input = Call<any, any, any> | Calls;

/** Error classes, as `Err.of` gives them. */
export type Constructors = ReadonlyArray<new (value: any) => unknown>;
