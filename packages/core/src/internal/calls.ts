import type { Call } from "../call/Call.ts";
import type { Signer } from "../signer/service.ts";
import type { Transport } from "../transport/service.ts";

/** Several calls, whatever they return. */
export type Calls = ReadonlyArray<Call<any, any>>;

/** What sending takes: one call, or several. */
export type Input = Call<any, any> | Calls;

/** What sending needs: a wallet to sign, a node to follow what was sent. */
export type Env = Signer | Transport;

/** Error classes, as `Err.of` gives them. */
export type Constructors = ReadonlyArray<new (value: any) => unknown>;
