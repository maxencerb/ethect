import { DateTime, Effect, Option, type Stream } from "effect";
import { type Address, Signer, Tx } from "@ethect/core";
import { Safe, SafeApp } from "@ethect/core/safe";
import type { Services } from "./ethect.ts";
import { callsWithNotes, type Payment, paymentsOf } from "./payments.ts";

/**
 * A list of payments that the owners of a Safe were asked for: one transaction in its queue.
 *
 * The queue is kept by Safe's service, where Safe{Wallet} puts each transaction as an owner signs it.
 * Every owner reads the same one, so this page keeps nothing of its own.
 */
export interface Run {
  /** The hash the owners sign. */
  readonly id: string;
  readonly payments: ReadonlyArray<Payment>;
  readonly askedAt?: Date | undefined;
  /** Where it stands, then each time an owner does something, until it is paid or never will be. */
  readonly changes: Stream.Stream<Safe.Status | Safe.Missing, unknown, Services>;
}

const siteOf = Option.liftThrowable((url: string) => new URL(url).origin);

/** Whether this app asked for a transaction, as its proposer says. */
const isOurs = ({ origin }: Safe.Transaction) =>
  Option.contains(siteOf(origin?.url ?? ""), location.origin);

/** What this app asked a Safe for and waits for its owners. The last one first. */
export const waitingOf = Effect.fnUntraced(function* (safe: Address.Address) {
  const waiting = yield* Safe.waiting(safe);
  const runs = yield* Effect.forEach(waiting.filter(isOurs), (transaction) =>
    paymentsOf(transaction).pipe(
      Effect.map((payments): Run => ({
        id: transaction.safeTxHash,
        payments,
        askedAt: transaction.proposedAt && DateTime.toDate(transaction.proposedAt),
        changes: Safe.changes(transaction),
      })),
      Effect.option, // this app asked for something else once, or somebody else did in its name
    ),
  );
  return runs.flatMap(Option.toArray).toReversed();
});

/**
 * Asks the Safe for one transaction that makes every payment. The owner signs it, or refuses. What
 * would fail fails before, and `onAsking` is run once the window of Safe opens.
 */
export const propose = (payments: ReadonlyArray<Payment>, onAsking: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const from = yield* Signer.address;
    const calls = callsWithNotes(payments);
    yield* Tx.simulate(calls, { from });
    yield* onAsking;
    const pending = yield* Tx.submit(calls, { from });
    const run: Run = {
      id: pending._tag === "Handle" ? pending.id : pending.hashes.join(),
      payments,
      askedAt: new Date(),
      // The page around says it, and has no limit: Safe's service is asked for nothing.
      changes: SafeApp.changes(pending),
    };
    return run;
  });
