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
 * The page asks Safe's service, and answers "Request failed" when that one fails. A question that
 * is refused or gets no answer is asked again, four times over 7.5 seconds: what waits for
 * its owners for days is not lost to one bad moment.
 */
import { Effect, Schedule } from "effect";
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

/** Where the transaction with this hash stands: the hash its owners sign, and no other. */
export const status = (safeTxHash: string): Effect.Effect<Safe.Status, SafeAppError, SafeApp> =>
  transaction({ safeTxHash }).pipe(
    Effect.retry({
      schedule: Schedule.exponential("500 millis"),
      times: 4,
      while: (error) => error.reason === "Refused" || error.reason === "NoAnswer",
    }),
    Effect.map(statusOf),
  );

/** Whether nothing can happen to it any more. */
export const isOver = ({ _tag }: Safe.Status): boolean =>
  _tag !== "Confirming" && _tag !== "Confirmed";
