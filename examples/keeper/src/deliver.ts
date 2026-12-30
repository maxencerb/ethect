import { Data, Deferred, type Duration, Effect, FiberSet, Option, Schedule } from "effect";
import { Address, type Call, Signer, type Transport, Tx } from "@ethect/core";
import { Eth, type Receipt } from "@ethect/core/rpc";
import { Alerts } from "./Alerts.ts";
import { type FeePolicy, feesFor } from "./fees.ts";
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

  const noteOf = (what: string) =>
    Effect.map(state.notes, (notes) => notes.find((note) => note.what === what));

  /** The last version of a note, as the library follows it. */
  const pendingOf = ({ raw, hashes, nonce }: Note) =>
    Tx.fromSigned({ raw, hash: hashes.at(-1)!, nonce, from: me, chainId });

  /** Each version is noted down once it is signed. When that fails, it does not leave. */
  const noting = (what: string, repays: bigint) => ({
    maxGasPrice: policy.maxFeePerGas,
    onSigned: Effect.fnUntraced(function* (signed: Signer.Signed) {
      const { hash, ...rest } = signed;
      const { gas = 0n, maxFeePerGas = 0n } = Tx.fromSigned(signed).fields?.[0] ?? {};
      const cost = gas * maxFeePerGas;
      const before = (yield* state.notes).find(({ nonce }) => nonce === signed.nonce);
      yield* state.put({
        ...rest,
        what,
        repays,
        hashes: [...(before?.hashes ?? []), hash],
        costs: before !== undefined && before.costs > cost ? before.costs : cost,
      });
    }),
  });

  /** Waits for the nonce of a note to be used, by whichever version of it. */
  const outcomeOf = (note: Note) =>
    Tx.wait(pendingOf(note)).pipe(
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

  /** Sends what waits for too long again, at its nonce: with more fees, or empty when it would revert. */
  const renew = Effect.fnUntraced(function* (note: Note) {
    const { what, nonce, repays } = note;
    // A reorg can take back what an earlier run had mined before this one, and leave it out. Nobody
    // uses its nonce any more, and all that comes after it waits.
    const next = yield* Eth.getTransactionCount(me, "pending");
    if (nonce > next && !(yield* state.notes).some((other) => other.nonce === next)) {
      yield* Effect.log(`Nonce ${next} was left unused: it is filled`);
      return yield* send(`Nonce ${next}`, { to: me }, 0n, { nonce: next });
    }
    const pending = pendingOf(note);
    const isUseful = yield* Tx.simulate(pending.calls![0]!, { from: me }).pipe(
      Effect.as(true),
      Effect.catchTag("TxReverted", () => Effect.succeed(false)),
    );
    yield* (isUseful ? Tx.speedUp : Tx.cancel)(pending, noting(what, repays));
    yield* Effect.log(
      `${what}: ${isUseful ? "sent again with more fees" : "of no use, cancelled"}`,
    );
  });

  /** Follows what was sent until its nonce is used, and counts what that cost. */
  const finish = Effect.fnUntraced(function* (what: string) {
    let outcome = Option.none<Outcome>();
    let note = yield* noteOf(what);
    while (note !== undefined && Option.isNone(outcome)) {
      outcome = yield* outcomeOf(note).pipe(Effect.timeoutOption(policy.patience));
      if (Option.isNone(outcome) && (yield* isUsed(note))) {
        // The wait looks at a few blocks before it says what used a nonce: it gets the time.
        outcome = yield* outcomeOf(note).pipe(Effect.timeoutOption("1 minute"));
      }
      if (Option.isNone(outcome)) {
        yield* renew(note).pipe(
          Effect.catchReason("SignerError", "ReplacementUnderpriced", () =>
            alerts.send(`stuck:${what}`, `${what} is stuck, and more fees are over the limit`),
          ),
          Effect.catch(tell(what)),
        );
        note = yield* noteOf(what);
      }
    }
    if (note === undefined || Option.isNone(outcome)) return;
    const ended = outcome.value;
    const cost =
      ended._tag === "Taken" ? 0n : ended.receipt.gasUsed * (ended.receipt.effectiveGasPrice ?? 0n);
    yield* state.end(note.nonce, cost).pipe(Effect.tapError(tell(what)), Effect.retry(outage));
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

  /**
   * Sends a call and follows it, on the side. Gives whether it was noted down. A send that fails
   * sent nothing, and its nonce goes to the next one: its note goes too.
   */
  const send = Effect.fnUntraced(function* (
    what: string,
    call: Call.Call<any, any>,
    repays: bigint,
    fields: Tx.Fields,
  ): Effect.fn.Return<boolean, never, Signer.Sender | Transport.Transport> {
    const isNoted = yield* Deferred.make<boolean>();
    const { maxGasPrice, onSigned } = noting(what, repays);
    yield* Tx.submit(call, {
      fields,
      maxGasPrice,
      onSigned: (signed) => Effect.andThen(onSigned(signed), () => Deferred.succeed(isNoted, true)),
    }).pipe(
      Effect.asVoid,
      // With a time limit around it, a send that ran out of time may have left: it is followed.
      Effect.catchTag("TxLost", () => Effect.void),
      Effect.matchEffect({
        onSuccess: () => finish(what),
        onFailure: Effect.fnUntraced(function* (error) {
          yield* tell(what)(error);
          const note = yield* noteOf(what);
          if (note !== undefined) yield* Effect.retry(state.end(note.nonce, 0n), outage);
        }),
      }),
      Effect.ensuring(Deferred.succeed(isNoted, false)),
      // What fails is tried again: the rest is a bug.
      Effect.orDie,
      FiberSet.run(running),
    );
    return yield* Deferred.await(isNoted);
  });

  return {
    /** What is on its way. */
    notes: state.notes,

    /** Notes a call down, then sends it on the side. Gives whether that was done. */
    start: Effect.fn("start")(function* (
      what: string,
      { call, repays }: { readonly call: Call.Call<any, any>; readonly repays: bigint },
      baseFee: bigint,
    ) {
      const fees = feesFor(baseFee, policy);
      if (fees === undefined) {
        yield* tell(what)(new NotSent({ topic: "gas", message: "gas is over the limit" }));
        return false;
      }
      const isSent = yield* send(what, call, repays, fees);
      if (isSent) yield* Effect.log(`${what}: sent`);
      return isSent;
    }),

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
      for (const { raw } of left) yield* Effect.ignore(Eth.sendRawTransaction(raw));
      yield* Effect.forEach(left, ({ what }) => finish(what), {
        concurrency: "unbounded",
        discard: true,
      });
    }),

    /** Ends with the first bug in what runs on the side. */
    failure: FiberSet.join(running),
  };
});
