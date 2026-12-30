/**
 * Sending. This file imports `Tx`, `Err` for the errors a wait reads a revert with, and the
 * calls of another file. The steps, what is pending, the receipts and every failure are of
 * modules it does not import.
 */
import { Call, Err, Tx } from "@ethect/core";
import { Effect } from "effect";
import { paid, write } from "./calls.js";
import { user } from "./given.js";

type Calls = ReadonlyArray<Call.Call<any, any>>;

// how many signatures the calls take, and what is in each
export const steps = Tx.plan([write, paid]);
export const stepOfOne = Tx.plan(write, { batch: "never", from: user });

// what is piped around a verb of one's own
export const said = Effect.map(Tx.Options, (options) => options);

// one signature: calls, or a step
export const submitted = Tx.submit(write);
export const together = Tx.submit([write, paid], { id: "0x1d" });
export const stepByStep = Effect.gen(function* () {
  const [first] = yield* Tx.plan([write, paid]);
  return first === undefined ? undefined : yield* Tx.submit(first);
});

// what a signer answered, as it is stored, and the wait for it
export const pending: Tx.Pending = { _tag: "Transactions", hashes: [], from: user, chainId: 1 };
export const receipts = Tx.wait(pending);
export const deep = Tx.wait(pending, {
  confirmations: "finalized",
  errors: Err.of([write, paid]),
});

// something in the place of what is not mined yet
export const faster = Tx.speedUp(pending, { maxGasPrice: 1n });
export const heldTo = (call: Tx.Sendable, maxFee: bigint) => Tx.send(call, { maxFee });
export const held = Effect.map(Tx.Options, ({ maxFee, maxGasPrice }) => ({ maxFee, maxGasPrice }));
export const maxima: Tx.Maxima = { maxFee: 1n };
export const cancelled = Tx.cancel(pending);
export const raisedUntil = (awaited: Tx.Pending, maxGasPrice: bigint) =>
  Effect.flatMap(Tx.speedUp(awaited, { maxGasPrice }), (raised) => Tx.wait(raised));

// where one transaction stands now, and a pending as the text it is stored as
export const standing = Tx.receipt("0x11");
export const standingWith = Tx.receipt("0x11", { errors: Err.of([write, paid]) });
export const written = Tx.toJson(pending);
export const read = Tx.fromJson(written);

// what the calls cost, before they are sent
export const cost = Tx.estimate(write, { from: user, fields: { gas: 1n } });
export const costOfAll = Tx.estimate([write, paid]);
export const costPiped = Tx.estimate(write).pipe(Tx.from(user));
export const limitOf = Effect.map(Tx.estimate(write), ({ fields: [{ gas }] }) => gas);
export const fieldsOf = Effect.map(Tx.estimate(write), ({ fields }) => fields);

// all of it: one call gives a receipt, several give the receipts
export const sent = Tx.send(write);
export const sentAll = Tx.send([write, paid], { batch: "atomic", fields: { gas: 1n } });
export const sentPiped = Tx.send([write, paid]).pipe(
  Tx.batch("atomic"),
  Tx.from(user),
  Tx.confirmations("finalized"),
  Tx.capabilities({ paymasterService: { url: "https://paymaster.example" } }),
  Tx.fields({ gas: 1n }),
);

// a function of one's own over any calls: its type is said with the calls it is given
export const planAll = <const C extends Calls>(calls: C) => Tx.plan(calls);
export const submitAll = <const C extends Calls>(calls: C) => Tx.submit(calls);
export const waitFor = <const C extends Calls>(awaited: Tx.Pending, calls: C) =>
  Tx.wait(awaited, { errors: Err.of(calls) });
// the failures that say it is over, caught apart from the others: they hold the receipts
export const endOf = <const C extends Calls>(awaited: Tx.Pending, calls: C) =>
  waitFor(awaited, calls).pipe(
    Effect.catchIf(Tx.isOutcome, (error) => Effect.succeed(error.receipts)),
  );
export const isOver = <E>(error: E) => Tx.isOutcome(error);
export const receiptFor = <const C extends Calls>(hash: `0x${string}`, calls: C) =>
  Tx.receipt(hash, { errors: Err.of(calls) });
export const sendOne = <A, E>(call: Call.Call<A, E>) => Tx.send(call);
export const costOf = <const C extends Calls>(calls: C) => Tx.estimate(calls);
export const sendAll = <const C extends Calls>(calls: C) => Tx.send(calls);

// a receipt has a name where it is sent
export const gasOf = (receipts: ReadonlyArray<Tx.Receipt>) =>
  receipts.reduce((total, { gasUsed }) => total + gasUsed, 0n);
export const firstOf = (receipts: ReadonlyArray<Tx.Receipt>) => receipts[0];
// and by its name it is still the data it was
export const rowOf = (receipt: Tx.Receipt): Record<string, unknown> => receipt;

export const sendAny = <const C extends Tx.Sendable>(call: C) => Tx.send(call);
export const sendMany = <const C extends ReadonlyArray<Tx.Sendable>>(calls: C) => Tx.send(calls);
// looked at before it is asked for, and its errors read once it is mined
export const checkAndSend = <const C extends Tx.Sendable>(call: C) =>
  Tx.simulate(call, { from: user }).pipe(Effect.andThen(Tx.send(call)));
export const previewed = <const C extends Tx.Sendable>(call: C) => Tx.preview(call, { from: user });
export const errorsOf = <const C extends ReadonlyArray<Tx.Sendable>>(calls: C) =>
  Tx.wait(pending, { errors: Err.of(calls) });
export const bytesOf = (call: Tx.Sendable) => Call.encode(call);
