/**
 * Where a Safe transaction stands: `getTxBySafeTxHash`, asked of the page around.
 *
 * | `txStatus`                             | Gives          |
 * | -------------------------------------- | -------------- |
 * | `AWAITING_CONFIRMATIONS`               | `"Confirming"` |
 * | `AWAITING_EXECUTION`                   | `"Confirmed"`  |
 * | `SUCCESS`, with its `txHash`           | `"Executed"`   |
 * | `FAILED`, with its `txHash`            | `"Failed"`     |
 * | either of them with no `txHash`        | `"Confirmed"`: which transaction it was is not known yet |
 * | `CANCELLED`                            | `"Replaced"`   |
 *
 * The page asks Safe's service, and answers "Request failed" when that one fails, whatever the
 * reason: an outage, or a transaction an owner deleted. A question that is refused or gets no answer
 * is asked again, after 0.5 s, then twice as long each time, up to a minute:
 *
 * ```text
 * a question of the app          four times more, over 7.5 seconds
 * the status of a batch          for ten minutes
 * what waits for its owners      for as long as it takes: an outage never ends the wait
 * ```
 */
import { type Duration, Effect, Schedule } from "effect";
import type { SafeAppError } from "../../internal/safeAppError.ts";
import type * as Safe from "../Safe.ts";
import { transaction, type Transaction } from "./answers.ts";
import type { SafeApp } from "./service.ts";

/** Reads it as a status. */
const statusOf = ({ detailedExecutionInfo, txHash, txStatus }: Transaction): Safe.Status => {
  const { confirmations, confirmationsRequired, nonce, safeTxHash, signers } =
    detailedExecutionInfo;
  const confirmedBy = confirmations.map(({ signer }) => signer.value);
  const progress: Safe.Progress = {
    safeTxHash,
    nonce,
    required: confirmationsRequired,
    confirmedBy,
    notYet: signers.map(({ value }) => value).filter((owner) => !confirmedBy.includes(owner)),
  };
  switch (txStatus) {
    case "AWAITING_CONFIRMATIONS":
      return { _tag: "Confirming", ...progress };
    case "CANCELLED":
      return { _tag: "Replaced", ...progress };
    case "AWAITING_EXECUTION":
      return { _tag: "Confirmed", ...progress };
    default:
      return txHash === undefined
        ? { _tag: "Confirmed", ...progress }
        : { _tag: txStatus === "SUCCESS" ? "Executed" : "Failed", ...progress, hash: txHash };
  }
};

/** The pauses between two questions while Safe's service fails. */
const growing = Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("1 minute")]);

/** Asks with this hash, the one its owners sign and no other, and again when the next answer may be better. */
const asked = (safeTxHash: string, schedule: Schedule.Schedule<Duration.Duration>) =>
  transaction({ safeTxHash }).pipe(
    Effect.retry({
      schedule,
      while: (error) => error.reason === "Refused" || error.reason === "NoAnswer",
    }),
    Effect.map(statusOf),
  );

type Asked = Effect.Effect<Safe.Status, SafeAppError, SafeApp>;

/** Where a transaction stands. It fails when Safe{Wallet} cannot say for 7.5 seconds. */
export const status = (safeTxHash: string): Asked =>
  asked(safeTxHash, Schedule.upTo(growing, { times: 4 }));

/** The same, which fails when Safe{Wallet} cannot say for ten minutes. */
export const patiently = (safeTxHash: string): Asked =>
  asked(safeTxHash, Schedule.max([growing, Schedule.during("10 minutes")]));

/** The same, asked until Safe{Wallet} can say. */
export const persistently = (safeTxHash: string): Asked => asked(safeTxHash, growing);

/** Whether nothing can happen to it any more. */
export const isOver = ({ _tag }: Safe.Status): boolean =>
  _tag !== "Confirming" && _tag !== "Confirmed";
