import type { Call } from "../call/Call.ts";
import type { Signer } from "../signer/service.ts";
import type { Transport } from "../transport/service.ts";

/** What reading each call of a tuple gives. */
export type Results<C> = { readonly [I in keyof C]: C[I] extends Call<infer A, any> ? A : never };

/** The errors a set of calls declares. */
export type ErrorsOf<C> = C extends ReadonlyArray<Call<any, infer E>> ? E : never;

/** Several calls, whatever they return. */
export type Calls = ReadonlyArray<Call<any, any>>;

/** What sending takes: one call, or several. */
export type Input = Call<any, any> | Calls;

/** One call as the tuple of itself, several as they are. */
export type AsCalls<I> = I extends Calls ? I : readonly [I];

/** What sending needs: a wallet to sign, a node to follow what was sent. */
export type Env = Signer | Transport;

/** Error classes, as `Err.of` gives them. */
export type Constructors = ReadonlyArray<new (value: any) => unknown>;
