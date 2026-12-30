import { Data, type Duration, Effect, FiberSet, Option, Schedule, Semaphore } from "effect";
import { Address, Call, Signer, type Transport, Tx } from "@ethect/core";
import { Eth, type Receipt } from "@ethect/core/rpc";
import { Alerts } from "./Alerts.ts";
import { type FeePolicy, type Fees, feesFor, raise } from "./fees.ts";
import { type Note, NotSent, State } from "./State.ts";

export interface DeliveryPolicy extends FeePolicy {
  /** How long a transaction may wait for a block before it is sent again with more fees. */
  readonly patience: Duration.Input;
  /** How long a stop waits for what is on its way. */
  readonly stopWithin: Duration.Input;
}

/** The notes are of another key, or of another chain: sent from here, they would be paid again. */
export class OtherNotes extends Data.TaggedError("OtherNotes")<{ readonly message: string }> {}

/** How a nonce was used. */
type Outcome =
  | { readonly _tag: "Mined"; readonly receipt: Receipt.Receipt }
  | { readonly _tag: "Reverted"; readonly receipt: Receipt.Receipt; readonly why: string }
  /** By a transaction that is none of ours. */
  | { readonly _tag: "Taken" };

const reverted = ({ message, receipts }: Tx.Reverted): Outcome => ({
  _tag: "Reverted",
  receipt: receipts[0]!,
  why: message,
});

/** The first version of a note that is in a block. */
const minedOf = ({ hashes }: Note) =>
  Effect.forEach(hashes, (hash) =>
    Tx.receipt(hash).pipe(
      Effect.map(Option.map((receipt): Outcome => ({ _tag: "Mined", receipt }))),
      Effect.catchTag("TxReverted", (error) => Effect.succeedSome(reverted(error))),
    ),
  ).pipe(Effect.map((found): Outcome => found.flatMap(Option.toArray)[0] ?? { _tag: "Taken" }));

const outage = Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("10 seconds")]);

/**
 * Sends each transaction until its nonce is used, and pays for it once. Nothing leaves before a
 * note of it is saved, and what is sent again is sent at the same nonce: whatever stops the
 * program, the next start finds in the notes all that can still be mined.
 */
export const makeDelivery = Effect.fn("makeDelivery")(function* (policy: DeliveryPolicy) {
  const state = yield* State;
  const alerts = yield* Alerts;
  const me = yield* Signer.address;
  const chainId = yield* Eth.chainId();
  const running = yield* FiberSet.make<void, never>();
  const oneAtATime = yield* Semaphore.make(1);

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      const count = yield* FiberSet.size(running);
      if (count === 0) return;
      yield* Effect.log(`Stopping: waiting for ${count} transactions`);
      yield* FiberSet.awaitEmpty(running).pipe(Effect.timeoutOption(policy.stopWithin));
      const left = yield* FiberSet.size(running);
      if (left > 0) yield* Effect.log(`${left} are left: the next start waits for them`);
    }),
  );

  /** What went wrong, as an alert: those of a kind are one. */
  const tell = (what: string) => (error: { readonly _tag: string; readonly message: string }) =>
    error instanceof NotSent
      ? alerts.send(error.topic, `${what} was not sent: ${error.message}`)
      : alerts.send(`failed:${what}`, `${what} failed: ${error.message}`);

  const nodeFails = (error: { readonly message: string }) =>
    alerts.send("node", `The node fails: ${error.message}`);

  /** Signs a note with its fees, and saves it. Nothing is sent. */
  const sign = Effect.fnUntraced(function* (note: Omit<Note, "raw">) {
    const { nonce, to, data, gas, maxFeePerGas, maxPriorityFeePerGas } = note;
    const { raw, hash, from, chainId } = yield* Signer.signTransaction(
      { to, data },
      { fields: { nonce, gas, maxFeePerGas, maxPriorityFeePerGas } },
    );
    const cost = gas * maxFeePerGas;
    const signed: Note = {
      ...note,
      raw,
      from,
      chainId,
      hashes: [...note.hashes, hash],
      costs: cost > note.costs ? cost : note.costs,
    };
    yield* state.put(signed);
    return signed;
  });

  /** Signs and saves at the first nonce that neither the node nor a note has. */
  const take = (what: string, draft: Pick<Note, "to" | "data" | "repays" | "gas"> & Fees) =>
    Effect.gen(function* () {
      const taken = new Set((yield* state.notes).map(({ nonce }) => nonce));
      let nonce = yield* Eth.getTransactionCount(me, "pending");
      while (taken.has(nonce)) nonce++;
      return yield* sign({ ...draft, what, nonce, hashes: [], costs: 0n });
    }).pipe(Semaphore.withPermit(oneAtATime));

  /** Hands a note to the node. When no answer comes, it is asked again with the same bytes. */
  const send = ({ raw }: Note) =>
    Eth.sendRawTransaction(raw).pipe(
      Effect.tapErrorTag("TransportError", nodeFails),
      Effect.retry({ while: ({ _tag }) => _tag === "TransportError", schedule: outage }),
    );

  /** Waits for the nonce of a note to be used, by whichever version of it. */
  const outcomeOf = (note: Note) =>
    Tx.wait(
      Tx.fromSigned({
        raw: note.raw,
        hash: note.hashes.at(-1)!,
        nonce: note.nonce,
        from: me,
        chainId,
      }),
    ).pipe(
      Effect.map(([receipt]): Outcome => ({ _tag: "Mined", receipt: receipt! })),
      Effect.catchTags({
        TxReverted: (error) => Effect.succeed(reverted(error)),
        TxDropped: () => minedOf(note),
        // A node that has it no more says nothing of its nonce: it is sent again when its time is up.
        TxLost: ({ reason }) => (reason._tag === "NonceTaken" ? minedOf(note) : Effect.never),
      }),
      // A node that is down says nothing of the transaction: the wait starts again.
      Effect.tapError(nodeFails),
      Effect.retry(outage),
    );

  /** Whether a block has its nonce. No answer is a no: it is asked again. */
  const isUsed = ({ nonce }: Note) =>
    Eth.getTransactionCount(me, "latest").pipe(
      Effect.map((count) => count > nonce),
      Effect.orElseSucceed(() => false),
    );

  /** What to do about a note that waits for too long. Gives the note as it is from then on. */
  const renew = Effect.fnUntraced(function* (note: Note) {
    const { what, nonce, to, data } = note;
    // It is used by now: the wait finds out by what.
    if ((yield* Eth.getTransactionCount(me, "latest")) > nonce) return note;
    // A reorg can take back a transaction that was mined before this one, and leave it out.
    // Nobody uses its nonce any more, and all that comes after it waits.
    const next = yield* Eth.getTransactionCount(me, "pending");
    const isKept = (yield* state.notes).some((other) => other.nonce === next);
    if (nonce > next && !isKept) {
      const { maxFeePerGas, maxPriorityFeePerGas } = note;
      const fees = { gas: 21_000n, maxFeePerGas, maxPriorityFeePerGas };
      yield* deliver(yield* take(`Nonce ${next}`, { to: me, data: "0x", repays: 0n, ...fees }));
      yield* Effect.log(`Nonce ${next} was left unused: filled`);
      return note;
    }
    const isUseful = yield* Tx.simulate({ to, data }, { from: me }).pipe(
      Effect.as(true),
      Effect.catchTag("TxReverted", () => Effect.succeed(false)),
    );
    // A node that takes the same bytes had lost them.
    if (isUseful && Option.isSome(yield* Effect.option(send(note)))) return note;
    const fees = raise(note, policy);
    if (fees === undefined) {
      yield* alerts.send(`stuck:${what}`, `${what} is stuck, and more fees are over the limit`);
      return note;
    }
    const raised = yield* sign({
      ...note,
      ...(isUseful ? undefined : { to: me, data: "0x", gas: 21_000n }),
      ...fees,
    });
    yield* Effect.catch(send(raised), tell(what));
    yield* Effect.log(
      `${what}: ${isUseful ? "sent again with more fees" : "of no use, cancelled"}`,
    );
    return raised;
  });

  /** Follows what was sent until its nonce is used, and counts what that cost. */
  const finish = Effect.fnUntraced(function* (sent: Note) {
    const { what, nonce } = sent;
    let note = sent;
    let outcome = Option.none<Outcome>();
    while (Option.isNone(outcome)) {
      outcome = yield* outcomeOf(note).pipe(Effect.timeoutOption(policy.patience));
      if (Option.isNone(outcome) && (yield* isUsed(note))) {
        // The wait looks at a few blocks before it says what used a nonce: it gets the time.
        outcome = yield* outcomeOf(note).pipe(Effect.timeoutOption("1 minute"));
      }
      if (Option.isNone(outcome)) {
        note = yield* renew(note).pipe(Effect.catch((error) => Effect.as(tell(what)(error), note)));
      }
    }
    const ended = outcome.value;
    const cost =
      ended._tag === "Taken" ? 0n : ended.receipt.gasUsed * (ended.receipt.effectiveGasPrice ?? 0n);
    yield* state.end(nonce, cost).pipe(Effect.tapError(tell(what)), Effect.retry(outage));
    if (ended._tag === "Taken") {
      yield* alerts.send(
        "foreign",
        `${what} failed: its nonce was used by another program. Which one has this key?`,
      );
    } else if (ended._tag === "Reverted") {
      yield* alerts.send(`failed:${what}`, `${what} failed: ${ended.why}`);
    } else {
      yield* Effect.log(
        `${what}: ${ended.receipt.to === me ? "over" : "done"} in block ${ended.receipt.blockNumber}`,
      );
    }
  });

  /** Sends a note and follows it, on the side. What fails is tried again: the rest is a bug. */
  const deliver = (
    note: Note,
  ): Effect.Effect<unknown, never, Signer.Sender | Transport.Transport> =>
    Effect.catch(send(note), tell(note.what)).pipe(
      Effect.andThen(finish(note)),
      Effect.orDie,
      FiberSet.run(running),
    );

  return {
    /** What is on its way. */
    notes: state.notes,

    /** Notes a call down, then sends it on the side. Gives whether that was done. */
    start: Effect.fn("start")(
      function* (
        what: string,
        { call, repays }: { readonly call: Call.Call<any, any>; readonly repays: bigint },
        baseFee: bigint,
      ) {
        const fees = feesFor(baseFee, policy);
        if (fees === undefined) {
          return yield* new NotSent({ topic: "gas", message: "gas is over the limit" });
        }
        const { to, data } = yield* Call.encode(call);
        // A fifth more than it takes now: the state can be another one when it is mined.
        const estimate = yield* Tx.estimate(call, { from: me, fields: fees });
        const [{ gas }] = estimate.fields;
        const note = yield* take(what, { to: to!, data, repays, gas, ...fees });
        yield* deliver(note);
        yield* Effect.log(`${what}: sent`);
        return true;
      },
      (done, what) => Effect.catch(done, (error) => Effect.as(tell(what)(error), false)),
    ),

    /** Sends again what a run before this one left, and waits for the end of each. */
    resume: Effect.gen(function* () {
      const left = yield* state.notes;
      const other = left.find(
        (note) => (note.from ?? me) !== me || (note.chainId ?? chainId) !== chainId,
      );
      if (other !== undefined) {
        return yield* new OtherNotes({
          message: `The state file has transactions of ${Address.checksum(other.from ?? me)} on chain ${other.chainId}, and this is ${Address.checksum(me)} on chain ${chainId}. Start with that key and that chain until they are over, or with another STATE_FILE`,
        });
      }
      // refused when the node has it, or when it is mined: what follows tells
      for (const note of left) yield* Effect.ignore(send(note));
      yield* Effect.forEach(left, finish, { concurrency: "unbounded", discard: true });
    }),

    /** Ends with the first bug in what runs on the side. */
    failure: FiberSet.join(running),
  };
});
