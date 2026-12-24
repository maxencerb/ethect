/** The programs of the page `reference/tx/failures`, as they are written there. */
import { Effect, Schedule } from "effect";
import { type Call, Err, Tx } from "../../src/index.ts";

/** Waits until it is known how it ended, however long nobody answers. */
export const settled = <E>(pending: Tx.Pending, calls: ReadonlyArray<Call.Call<unknown, E>>) =>
  Tx.wait(pending, { errors: Err.of(calls) }).pipe(
    Effect.retry({
      // over, lost, or of another chain: asking again changes nothing. Otherwise nobody answered
      while: (error) =>
        !Tx.isOutcome(error) && error._tag !== "TxLost" && error._tag !== "TransportUnknownChain",
      schedule: Schedule.spaced("5 seconds"),
    }),
  );

/** The receipts, and the calls that are left to send. The `options` are those of the tests. */
export const sendAll = (
  calls: ReadonlyArray<Call.Call<unknown, unknown>>,
  options?: Tx.SendOptions,
) =>
  Tx.send(calls, options).pipe(
    Effect.map((receipts) => ({ receipts, left: [] })),
    Effect.catchTags({
      // the calls before `failedAt` went out, the others did not: `cause` says why
      TxPartial: ({ sent, failedAt }) =>
        Effect.map(settled(sent, calls), (receipts) => ({
          receipts,
          left: calls.slice(failedAt),
        })),
      // nobody answered: wait again, and sign nothing. Any other reason: a person has to look
      TxLost: (lost) =>
        lost.reason._tag === "Unanswered" && lost.pending !== undefined
          ? Effect.map(settled(lost.pending, calls), (rest) => {
              const receipts = [...lost.receipts, ...rest];
              return { receipts, left: calls.slice(receipts.length) };
            })
          : Effect.fail(lost),
    }),
  );
