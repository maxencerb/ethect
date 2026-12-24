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
 *
 * What an app submitted is first compared with the Safe, by `getSafeInfo`: the page would answer
 * "Request failed" for ever to the hash of what another account sent.
 */
import { type Duration, Effect, Schedule } from "effect";
import { SafeAppError } from "../../internal/safeAppError.ts";
import type * as Safe from "../Safe.ts";
import type * as Tx from "../../tx/Tx.ts";
import { info, transaction, type Transaction } from "./answers.ts";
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

/** Asks again when the next answer may be better. */
const again = <A>(
  question: Effect.Effect<A, SafeAppError, SafeApp>,
  schedule: Schedule.Schedule<Duration.Duration>,
) =>
  Effect.retry(question, {
    schedule,
    while: ({ reason }) => reason === "Refused" || reason === "NoAnswer",
  });

/** Asks with this hash, the one its owners sign and no other. */
const asked = (safeTxHash: string) => Effect.map(transaction({ safeTxHash }), statusOf);

/** The hash the owners sign, in what a submit gave: the id of a handle, or the hash of a transaction. */
const idOf = (pending: Tx.Pending) =>
  pending._tag === "Handle" ? pending.id : (pending.hashes[0] ?? "");

/** The same, once it is found to be of the Safe around the page. */
const ofSafe = (pending: Tx.Pending): Effect.Effect<string, SafeAppError, SafeApp> =>
  Effect.flatMap(info, ({ address, chainId }) =>
    pending.from === address && pending.chainId === chainId
      ? Effect.succeed(idOf(pending))
      : Effect.fail(
          new SafeAppError({
            reason: "Outside",
            message: `This was sent by ${pending.from} on chain ${pending.chainId}, and the page is in the Safe ${address} on chain ${chainId}, which knows nothing of it. Tx.wait follows it`,
          }),
        ),
  );

type Asked = Effect.Effect<Safe.Status, SafeAppError, SafeApp>;

/** Where what was submitted stands. It fails when Safe{Wallet} cannot say for 7.5 seconds. */
export const status = (pending: Tx.Pending): Asked =>
  again(Effect.flatMap(ofSafe(pending), asked), Schedule.upTo(growing, { times: 4 }));

/** What to follow of what was submitted, asked until Safe{Wallet} can say which Safe it is. */
export const known = (pending: Tx.Pending) => again(ofSafe(pending), growing);

/** Where a transaction stands. It fails when Safe{Wallet} cannot say for ten minutes. */
export const patiently = (safeTxHash: string): Asked =>
  again(asked(safeTxHash), Schedule.max([growing, Schedule.during("10 minutes")]));

/** The same, asked until Safe{Wallet} can say. */
export const persistently = (safeTxHash: string): Asked => again(asked(safeTxHash), growing);

/** Whether nothing can happen to it any more. */
export const isOver = ({ _tag }: Safe.Status): boolean =>
  _tag !== "Confirming" && _tag !== "Confirmed";
