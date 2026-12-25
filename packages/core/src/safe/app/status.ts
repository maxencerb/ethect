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
 * | `CANCELLED`                            | `"Replaced"`, once the node of the page proves it: see `taken.ts`. Until then who signed says which of the first two it is |
 *
 * The page asks Safe's service, and answers "Request failed" when that one fails, whatever the
 * reason: an outage, or a transaction an owner deleted. A question that is refused or gets no
 * answer is asked again, after 0.5 s, then twice as long each time, up to a minute:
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
import * as Now from "../../internal/now.ts";
import { SafeAppError } from "../../internal/safeAppError.ts";
import { pauses } from "../waiting.ts";
import type * as Safe from "../Safe.ts";
import type * as Tx from "../../tx/Tx.ts";
import { identity, transaction, type Transaction } from "./answers.ts";
import { Transport } from "../../transport/service.ts";
import type * as Address from "../../primitives/Address.ts";
import { node } from "./node.ts";
import type { SafeApp } from "./service.ts";
import { taken } from "./taken.ts";

type Asked = Effect.Effect<Safe.Status, SafeAppError, SafeApp>;

/** Reads it as a status. `"Replaced"` is only what Safe's service says of it. */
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

/** Asks again when the next answer may be better. */
const again = <A>(
  question: Effect.Effect<A, SafeAppError, SafeApp>,
  schedule: Schedule.Schedule<Duration.Duration>,
) =>
  Effect.retry(question, {
    schedule,
    while: ({ reason }) => reason._tag === "Refused" || reason._tag === "NoAnswer",
  });

/** What the node of the page says of a transaction that Safe's service calls cancelled. */
const proven = (safe: Address.Address, status: Safe.Status): Asked =>
  Effect.flatMap(node, (transport) =>
    taken({ safe, ...status }).pipe(
      Effect.provideService(Transport, transport),
      Effect.map((found): Safe.Status => {
        if (found !== undefined) return { ...status, ...found };
        const isSigned = status.confirmedBy.length >= status.required;
        return { ...status, _tag: isSigned ? "Confirmed" : "Confirming" };
      }),
    ),
  );

/** Asks with this hash, the one its owners sign and no other. */
const asked = (safe: Address.Address, safeTxHash: string): Asked =>
  Effect.flatMap(Effect.map(transaction({ safeTxHash }), statusOf), (status) =>
    status._tag === "Replaced" ? proven(safe, status) : Effect.succeed(status),
  );

/**
 * The hash the owners sign, in what a submit gave: the id of a handle, or the hash of a
 * transaction.
 */
const idOf = (pending: Tx.Pending) =>
  pending._tag === "Handle" ? pending.id : (pending.hashes[0] ?? "");

/** The same, once it is found to be of the Safe around the page. */
const ofSafe = (pending: Tx.Pending): Effect.Effect<string, SafeAppError, SafeApp> =>
  Effect.flatMap(identity, ({ address, chainId }) =>
    pending.from === address && pending.chainId === chainId
      ? Effect.succeed(idOf(pending))
      : Effect.fail(
          new SafeAppError({
            reason: { _tag: "Outside" },
            message: `This was sent by ${pending.from} on chain ${pending.chainId}, and the page is in the Safe ${address} on chain ${chainId}, which knows nothing of it. Tx.wait follows it`,
          }),
        ),
  );

/** Where what was submitted stands. It fails when Safe{Wallet} cannot say for 7.5 seconds. */
export const status = (pending: Tx.Pending): Asked =>
  again(
    Effect.flatMap(ofSafe(pending), (safeTxHash) => asked(pending.from, safeTxHash)),
    Schedule.upTo(pauses, { times: 4 }),
  );

/** What to follow of what was submitted, asked until Safe{Wallet} can say which Safe it is. */
export const known = (pending: Tx.Pending) => again(ofSafe(pending), pauses);

/** Where a transaction stands. It fails when Safe{Wallet} cannot say for ten minutes. */
export const patiently = (safe: Address.Address, safeTxHash: string): Asked =>
  again(
    asked(safe, safeTxHash),
    Now.counted(Schedule.max([pauses, Schedule.during("10 minutes")])),
  );

/** The same, asked until Safe{Wallet} can say. */
export const persistently = (safe: Address.Address, safeTxHash: string): Asked =>
  again(asked(safe, safeTxHash), pauses);
