/**
 * Reads made together, and the state of the chain as calls. This file imports `Call` and the
 * calls of another file. What each read gives, what it fails with and the layer are of modules
 * it does not import.
 */
import { Call } from "@ethect/core";
import { owner, pooled, read } from "./calls.js";
import { user } from "./given.js";

// a tuple and a record, at one block
export const tuple = Call.all([read, owner, pooled]);
export const record = Call.all({ balance: read, owner }, { block: "finalized" });
export const outcomes = Call.all([read, owner], { mode: "result" });

// how reads are merged into multicalls
export const tuned = Call.batching({ window: "10 millis", maxCalls: 500 });
export const direct = Call.direct;

// the state of the chain: a call to read beside the others
export const height = Call.blockNumber;
export const chain = Call.chainId;
export const balance = Call.balance(user);
export const hash = Call.blockHash(1n);
export const withState = Call.all({ balance: read, height: Call.blockNumber, at: Call.timestamp });
export const heightAt = Call.blockNumber.pipe(Call.block("finalized"));

// a function of one's own over any calls: its type is said with the calls it is given
export const readAll = <const C extends ReadonlyArray<Call.View<any, any> | Call.Raw>>(calls: C) =>
  Call.all(calls);
export const readEach = <const C extends ReadonlyArray<Call.View<any, any> | Call.Raw>>(calls: C) =>
  Call.all(calls, { mode: "result" });
export const readRecord = <const C extends Readonly<Record<string, Call.View<any, any>>>>(
  calls: C,
) => Call.all(calls);
export const readOne = <A, E>(read: Call.Read<A, E>) => read.pipe(Call.unbatched);

// a row per token, a record of anything, in both modes, and a function over any nesting
export const rows = Call.all([user].map((of) => ({ ether: Call.balance(of), read })));
export const settledRows = Call.all(
  { rows: [{ owner }], pair: [read, pooled] },
  { mode: "result" },
);
export const readAny = <const C extends Call.Calls>(calls: C) => Call.all(calls);
export const settleAny = <const C extends Call.Calls>(calls: C) =>
  Call.all(calls, { mode: "result" });
