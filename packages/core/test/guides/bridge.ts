/** The programs of `guides/bridge` that bring ether back, as the page has them. */
import { Data, DateTime, Effect, Option, Schedule } from "effect";
import { base, mainnet } from "../../src/chains.ts";
import { type Call, Signer, Transport, Tx } from "../../src/index.ts";
import { Withdrawal } from "../../src/op-stack.ts";

// withdraw.ts

export const start = (value: bigint) =>
  Effect.gen(function* () {
    // a smart account may not be yours at this
    // address on Ethereum: ask for one then
    const me = yield* Signer.address;
    const sent = yield* Tx.submit(Withdrawal.ether({ to: me, value }));
    // before it is in a block: a page that closes now still finds it.
    // A row of a database does as well
    localStorage.setItem("withdrawal", Tx.toJson(sent));
  }).pipe(Transport.on(base));

// stored.ts

/** Nothing was kept, or a transaction that started no withdrawal. */
export class NotStarted extends Data.TaggedError("NotStarted")<{}> {
  override readonly message = "No withdrawal was started here";
}

/** The withdrawal, read on Base in the transaction that started it. */
export const stored = Effect.gen(function* () {
  const sent = Tx.fromJson(localStorage.getItem("withdrawal"));
  if (Option.isNone(sent)) return yield* new NotStarted();
  const receipts = yield* Tx.wait(sent.value);
  const logs = receipts.flatMap((receipt) => receipt.logs);
  const [withdrawal] = yield* Withdrawal.of(base, { logs });
  return withdrawal ?? (yield* new NotStarted());
}).pipe(
  // it reverted, or was dropped
  Effect.catchIf(Tx.isOutcome, () => new NotStarted()),
  Transport.on(base),
);

// show.ts

const date = (at: DateTime.Utc) =>
  DateTime.formatLocal(at, { dateStyle: "medium", timeStyle: "short" });

/** What the page says. Nothing is signed. */
export const sentence = (status: Withdrawal.Status): string => {
  switch (status._tag) {
    case "WaitingToProve":
      return status.until ? `Ready to prove on ${date(status.until)}` : "Not ready to prove yet";
    case "ReadyToProve":
      // the claim it was proved with fell
      return status.refused ? "Prove your withdrawal again" : "Prove your withdrawal";
    case "ChallengePeriod":
      return status.until ? `Ready to finish on ${date(status.until)}` : "On hold: no date yet";
    case "ReadyToFinalize":
      return "Finish your withdrawal";
    case "Paused":
      return "The bridge is paused. Come back later";
    case "Finalized":
      return status.undelivered ? "Not handed over yet: ask again" : "Finished";
  }
};

export const show = (withdrawal: Withdrawal.Withdrawal) =>
  Effect.gen(function* () {
    return sentence(yield* Withdrawal.status(withdrawal));
  }).pipe(Transport.on(mainnet));

// next.ts

/** The step that is due, if one is. */
const due = (withdrawal: Withdrawal.Withdrawal, status: Withdrawal.Status) => {
  switch (status._tag) {
    case "ReadyToProve":
      // built from the node of Base, sent on Ethereum
      return Withdrawal.prove(withdrawal, status.games).pipe(Transport.on(base));
    case "ReadyToFinalize":
      return Effect.succeed(Withdrawal.finalize(withdrawal, status.proof));
    default:
      return undefined;
  }
};

/** Waits for a step, then forgets it. */
const settle = (step: string, sent: Tx.Pending) =>
  Tx.wait(sent).pipe(
    // reverted, or dropped: it is over too
    Effect.catchIf(Tx.isOutcome, () => Effect.void),
    Effect.andThen(Effect.sync(() => localStorage.removeItem(step))),
  );

/** Sends a step, and keeps it before it is in a block. */
const send = (step: string, call: Call.Call<unknown, unknown>, fields: Tx.Fields = {}) =>
  Effect.gen(function* () {
    const sent = yield* Tx.submit(call, { fields });
    localStorage.setItem(step, Tx.toJson(sent));
    yield* settle(step, sent);
  });

/** The button: does the step that is due, if one is. */
export const next = (withdrawal: Withdrawal.Withdrawal) =>
  Effect.gen(function* () {
    const status = yield* Withdrawal.status(withdrawal);
    const call = due(withdrawal, status);
    if (call === undefined) return status;

    const step = `${status._tag} ${withdrawal.hash}`;
    const kept = Tx.fromJson(localStorage.getItem(step));
    // one of the last visit may still be mined: wait for it, send no other
    const sending = Option.isSome(kept)
      ? settle(step, kept.value)
      : Effect.flatMap(call, (call) => send(step, call));
    yield* sending.pipe(
      Effect.catchReason("TxLost", "UnknownTransaction", ({ nonce }, lost) =>
        nonce === undefined
          ? Effect.fail(lost) // from a wallet: look in it first
          : // no node has it any more. At its nonce, one of the two is mined
            Effect.flatMap(call, (call) => send(step, call, { nonce })),
      ),
    );
    return yield* Withdrawal.status(withdrawal);
  }).pipe(Transport.on(mainnet));

// server.ts

export const finish = Effect.flatMap(stored, next).pipe(
  Effect.tapError((error) => Effect.logWarning(error.message)),
  // a node that is away, or false claims: the next turn asks again
  Effect.catchIf(
    ({ _tag }) => _tag !== "NotStarted" && _tag !== "WithdrawalUndone",
    () => Effect.void,
  ),
  Effect.repeat({
    until: (status) => status?._tag === "Finalized",
    schedule: Schedule.spaced("10 minutes"),
  }),
);
