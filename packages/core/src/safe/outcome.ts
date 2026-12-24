/**
 * What became of a transaction of a Safe, on the node alone: whoever executed it, it is in the
 * logs of the Safe.
 *
 * ```text
 * nonce()                                the Safe's, with the number of the block
 *   not past the transaction's           it is still open: nothing more is asked
 *   past it: eth_getLogs                 ExecutionSuccess and ExecutionFailure of the Safe, from
 *                                        the block it was made at
 *     one has its hash                   executed, or failed
 *     none has                           another took its nonce, or the node that answered is
 *                                        behind the one before it: nonce() 10 blocks ago
 *       past it already                  replaced
 *       not yet                          still open: asked again later, the logs settle it
 * ```
 *
 * "Replaced" lets a program send again, so it is said only once the logs had 10 blocks to say
 * otherwise.
 *
 * One that its owner executed at once is first looked for in the receipt of that transaction. When
 * that one reverted, nothing of it is kept and the nonce is free. Then the logs are asked:
 *
 * ```text
 * they have its hash              executed, or failed: the same calls were sent again at this nonce
 * its owner had signed it         what the logs say: anyone can take that signature from the
 *                                 transaction that reverted, and execute it while the nonce is free
 * sending it was the approval     failed: the approval ended with that transaction
 * ```
 */
import { Effect, Option } from "effect";
import { between } from "../events/range.ts";
import { ask } from "../internal/ask.ts";
import type { SafeError } from "../internal/safeError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import { getTransactionReceipt } from "../rpc/namespaces/eth/transactions.ts";
import type * as Log from "../rpc/shapes/chain/Log.ts";
import type * as Transport from "../transport/service.ts";
import { nonceAt, type Reads } from "./account.ts";
import { Contract } from "./contract.ts";
import { submitted } from "./handle.ts";
import type * as Safe from "./Safe.ts";

/** What became of it. */
export type Outcome =
  | { readonly _tag: "Open" }
  | { readonly _tag: "Executed" | "Failed"; readonly hash: Hash.Hash }
  | { readonly _tag: "Replaced" };

type Asked = Effect.Effect<Outcome, SafeError | Transport.Error, Reads>;

const open: Outcome = { _tag: "Open" };

/** Blocks the logs of the Safe have to say what took a nonce. */
const SETTLED = 10n;

/** The hash an execution log is of: in a topic from 1.4.1, first in the data in 1.3.0. */
const hashIn = ({ topics, data }: Log.Log): string => topics[1] ?? data.slice(0, 66);

/** The executions of a Safe among logs. */
const executions = (safe: Address.Address, logs: ReadonlyArray<Log.Log>) =>
  logs.flatMap((log) => {
    const success = log.topics[0] === Contract.ExecutionSuccess.topic;
    const { transactionHash: hash } = log;
    return log.address === safe &&
      hash !== null &&
      (success || log.topics[0] === Contract.ExecutionFailure.topic)
      ? [{ of: hashIn(log), outcome: { _tag: success ? "Executed" : "Failed", hash } as const }]
      : [];
  });

/** What became of a transaction left to the owners, whoever executed it. */
const inLogs: (of: Safe.Submitted) => Asked = Effect.fnUntraced(function* ({
  safe,
  safeTxHash,
  nonce,
  since,
}) {
  const now = yield* nonceAt(safe, "latest");
  if (now.nonce <= nonce) return open;
  const topics = [[Contract.ExecutionSuccess.topic, Contract.ExecutionFailure.topic]];
  const logs = yield* between({ address: safe, topics }, since, "latest");
  const found = executions(safe, logs).find((execution) => execution.of === safeTxHash);
  if (found !== undefined) return found.outcome;
  if (now.block < SETTLED) return open;
  const wasPast = yield* nonceAt(safe, now.block - SETTLED).pipe(
    Effect.map((before) => before.nonce > nonce),
    // a Safe that was not there yet had used no nonce
    Effect.catchTag("SafeError", () => Effect.succeed(false)),
  );
  return wasPast ? { _tag: "Replaced" } : open;
});

/**
 * What became of a transaction executed at once, when what was sent came to nothing: `sent`, unless
 * the Safe ran it all the same, or still can.
 */
const undone = (of: Safe.Submitted, sent: Outcome): Asked =>
  Effect.map(inLogs(of), (found) =>
    of.signedBy !== undefined || found._tag === "Executed" || found._tag === "Failed"
      ? found
      : sent,
  );

/**
 * What became of a transaction executed at once, in the transaction its owner sent. That one may
 * run at a later nonce than the one it was made for, when another got in before it: its receipt
 * says it, and the hash does not. With no receipt, the owner may have sent it again with more
 * fees: the logs have it, or nothing is said of it.
 */
const inReceipt: (of: Safe.Submitted, hash: Hash.Hash) => Asked = Effect.fnUntraced(
  function* (of, hash) {
    const receipt = yield* ask(getTransactionReceipt(hash));
    if (receipt === null) {
      const found = yield* inLogs(of);
      return found._tag === "Replaced" ? open : found;
    }
    if (receipt.status === "reverted") return yield* undone(of, { _tag: "Failed", hash });
    const own = executions(of.safe, receipt.logs);
    return (own.find((execution) => execution.of === of.safeTxHash) ?? own[0])?.outcome ?? open;
  },
);

/** What became of a transaction of a Safe. */
export const outcome = (of: Safe.Submitted): Asked => {
  const { execution } = of;
  if (execution === undefined) return inLogs(of);
  if (execution._tag === "Transactions") return inReceipt(of, execution.hashes[0]!);
  return Option.match(submitted(execution), {
    // a sender of its own kind: the node knows nothing of its handle, and the logs what it did
    onNone: () => Effect.map(inLogs(of), (found) => (found._tag === "Replaced" ? open : found)),
    // a Safe that owns this one: what became of the transaction it executes this one with
    onSome: (owner) =>
      Effect.flatMap(outcome(owner), (found) => {
        if (found._tag === "Open") return Effect.succeed(open);
        return found._tag === "Executed" ? inReceipt(of, found.hash) : undone(of, found);
      }),
  });
};
