/**
 * Simulation. This file imports `Tx` and the calls of another file. What each call returns, the
 * errors a revert may be and the transport are of modules it does not import.
 */
import { type Call, Tx } from "@ethect/core";
import { Effect } from "effect";
import { paid, read, write } from "./calls.js";
import { user } from "./given.js";

export const simulation = Tx.simulate([write, read], { from: user });
export const alone = Tx.simulate(write);
export const inTenMinutes = (now: bigint) =>
  Tx.simulate(write, { from: user, blockOverride: { time: now + 600n } });
export const measured = Tx.simulate([write, paid], { method: "simulateV1", block: "finalized" });
// named in the call, the method gives a gas limit per call: a list, with nothing to check
export const limits = Effect.map(measured, ({ gas }) => gas.map((limit) => ({ gas: limit })));
export const gasOfEach = Effect.map(measured, ({ gas }) => gas);

// a function of one's own over any calls: its type is said with the calls it is given
export const dryRun = <const C extends ReadonlyArray<Call.Call<any, any>>>(calls: C) =>
  Tx.simulate(calls, { from: user });
export const dryRunOne = <A, E>(call: Call.Call<A, E>) => Tx.simulate(call);
export const resultsOf = <const C extends ReadonlyArray<Call.Call<any, any>>>(calls: C) =>
  Effect.map(Tx.simulate(calls), ({ results }) => results);

// the options are read as they are given, in a function of one's own as well
export const priced = <const C extends Tx.Sendable>(call: C) => Tx.estimate(call, { from: user });
export const pricedFor = <const C extends Tx.Sendable>(call: C, options: Tx.EstimateOptions) =>
  Tx.estimate(call, options);
export const measuredFor = <const C extends Tx.Sendable>(call: C, from?: typeof user) =>
  Tx.simulate(call, { ...(from && { from }), method: "simulateV1" });

// what the calls give and take, with and without what the tokens say of themselves
export const preview = Tx.preview([write, paid], { from: user });
export const described = Tx.preview(write, { from: user, metadata: true });
export const changes = Effect.map(preview, (given) => given.changes);
export const approvals = Effect.map(described, (given) => given.approvals);
export const unread = Effect.map(described, (given) => given.unread);
export const symbols = Effect.map(described, (given) =>
  given.changes.map((change) => ("symbol" in change ? change.symbol : undefined)),
);
export const previewOf = <const C extends ReadonlyArray<Call.Call<any, any>>>(calls: C) =>
  Tx.preview(calls, { from: user });
