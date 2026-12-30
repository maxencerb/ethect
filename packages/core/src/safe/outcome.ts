/**
 * What became of a transaction of a Safe, on the node alone: whoever executed it, it is in the
 * logs of the Safe.
 *
 * ```text
 * nonce()                      the Safe's, with the number of the block
 *   not past the transaction's   it is still open: nothing more is asked
 *   past it: eth_getLogs         ExecutionSuccess and ExecutionFailure of the Safe, from the block
 *                                it was made at
 *     one has its hash             executed, or failed
 *     none has                     replaced, once it is proven. Until then its nonce is used, and
 *                                  nothing more is said: asked again later
 *
 * the proof                    the Safe had the nonce n at the block b when the transaction was made.
 *                              Each execution takes one nonce and leaves one log, so the logs after b
 *                              are as many as the nonces used since n: none is missing, and the one
 *                              that took this nonce is among them, 10 blocks deep
 * ```
 *
 * "Replaced" lets a program send again. A node whose logs are late, or a transaction that says it
 * was made at another block than it was, never has the count: nothing is said then, however long it
 * takes. The 10 blocks are for a reorg, which could put this transaction in the place of the other.
 *
 * One that its owner executed at once is first looked for in the receipt of that transaction. When
 * that one reverted, nothing of it is kept and the nonce is free. Then the logs are asked:
 *
 * ```text
 * they have its hash              executed, or failed: the same calls were sent again at this nonce
 * its owner had signed it         what the logs say: anyone can take that signature from the
 *                                 transaction that reverted, and execute it while the nonce is free
 * sending it was the approval     reverted: the approval ended with that transaction
 * ```
 */
import { BigInt as BigInts, Effect, Option } from "effect";
import { between } from "../events/range.ts";
import { ask } from "../internal/ask.ts";
import { isOf } from "../internal/isOf.ts";
import type { SafeError } from "../internal/safeError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import { getTransactionReceipt } from "../rpc/namespaces/eth/transactions.ts";
import type * as Log from "../rpc/shapes/chain/Log.ts";
import type * as Transport from "../transport/service.ts";
import { SETTLED } from "../tx/wait/signs.ts";
import { nonceAt, type Reads } from "./account.ts";
import { Contract } from "./contract.ts";
import { read, type Sent } from "./handle.ts";

/** How the calls came to nothing: in a transaction that succeeded, or in one that reverted. */
type Undone = { readonly _tag: "Failed" | "Reverted"; readonly hash: Hash.Hash };

/** What became of it. */
export type Outcome =
  | {
      readonly _tag: "Open";
      /**
       * The Safe has used its nonce, and the logs do not say with what: it was executed, or another
       * was. It is not certain yet, and nobody has to sign it any more.
       */
      readonly isUsed?: true;
      /**
       * What was sent at once, and came to nothing. Someone can still execute it with its
       * signature.
       */
      readonly sent?: Undone;
    }
  | { readonly _tag: "Executed"; readonly hash: Hash.Hash }
  | Undone
  /** `by`: the transaction that executed another one at its nonce. */
  | { readonly _tag: "Replaced"; readonly by: Hash.Hash };

type Asked = Effect.Effect<Outcome, SafeError | Transport.Error, Reads>;

const open: Outcome = { _tag: "Open" };
const used: Outcome = { _tag: "Open", isUsed: true };

/**
 * How many blocks before the one a Safe was read at its executions are looked for: a reorg may put
 * one in an earlier block than the one it was first in.
 */
const MARGIN = 50n;

/** The hash an execution log is of: in a topic from 1.4.1, first in the data in 1.3.0. */
const hashIn = ({ topics, data }: Log.Log): string => topics[1] ?? data.slice(0, 66);

/** One transaction that a Safe ran: the hash its owners signed, and what became of it. */
export interface Execution {
  readonly of: string;
  readonly block: bigint;
  readonly outcome: { readonly _tag: "Executed" | "Failed"; readonly hash: Hash.Hash };
}

/** The topics of the logs of its executions. */
export const RAN = [[Contract.ExecutionSuccess.topic, Contract.ExecutionFailure.topic]] as const;

/** The executions of a Safe among logs. */
export const executions = (
  safe: Address.Address,
  logs: ReadonlyArray<Log.Log>,
): ReadonlyArray<Execution> =>
  logs.flatMap((log) => {
    const success = log.topics[0] === Contract.ExecutionSuccess.topic;
    const { blockNumber: block, transactionHash: hash } = log;
    return log.address === safe &&
      hash !== null &&
      block !== null &&
      (success || log.topics[0] === Contract.ExecutionFailure.topic)
      ? [
          {
            of: hashIn(log),
            block,
            outcome: { _tag: success ? "Executed" : "Failed", hash } as const,
          },
        ]
      : [];
  });

/** What became of a transaction left to the owners, whoever executed it. */
const inLogs: (of: Sent) => Asked = Effect.fnUntraced(function* ({
  safe,
  safeTxHash,
  nonce,
  since,
}) {
  const now = yield* nonceAt(safe, "latest");
  if (now.nonce <= nonce) return open;
  const from = BigInts.min(since.block, now.block);
  const logs = yield* between(
    { address: safe, topics: RAN },
    from > MARGIN ? from - MARGIN : 0n,
    "latest",
  );
  const all = executions(safe, logs);
  const found = all.find((execution) => execution.of === safeTxHash);
  if (found !== undefined) return found.outcome;
  const counted = all.filter(({ block }) => block > since.block && block <= now.block);
  const taker = counted[nonce - since.nonce];
  return counted.length === now.nonce - since.nonce &&
    taker !== undefined &&
    now.block - taker.block >= SETTLED
    ? { _tag: "Replaced", by: taker.outcome.hash }
    : used;
});

/**
 * What the logs say of a transaction that was sent, and whose sending the node does not know. It is
 * never said to be replaced. When sending it was the approval, it may still run at a later nonce:
 * the one it was made for says nothing then.
 */
const unseen = (of: Sent): Asked =>
  Effect.map(inLogs(of), (found) => {
    if (found._tag !== "Replaced" && found._tag !== "Open") return found;
    return of.signedBy !== undefined && (found._tag === "Replaced" || found.isUsed) ? used : open;
  });

/**
 * What became of a transaction executed at once, when what was sent came to nothing: `sent`, unless
 * the Safe ran it all the same, or still can.
 */
const undone = (of: Sent, sent: Outcome): Asked =>
  Effect.map(inLogs(of), (found) => {
    if (found._tag === "Executed" || found._tag === "Failed") return found;
    if (of.signedBy === undefined) return sent;
    return found._tag === "Open" && (sent._tag === "Failed" || sent._tag === "Reverted")
      ? { ...found, sent }
      : found;
  });

/**
 * What became of a transaction executed at once, in the transaction its owner sent. When sending it
 * was the approval, that one may run at a later nonce than the one it was made for, when another
 * got in before it: its receipt says it, and the hash does not. It is the last one of the Safe there:
 * a transaction leaves its log once its calls are over, after those that ran inside them. With no
 * receipt, the owner may have sent it again with more fees: the logs have it, or nothing is said of
 * it.
 */
const inReceipt: (of: Sent, hash: Hash.Hash) => Asked = Effect.fnUntraced(function* (of, hash) {
  const receipt = yield* ask(getTransactionReceipt(hash));
  if (receipt === null || !isOf(hash, receipt.transactionHash)) return yield* unseen(of);
  if (receipt.status === "reverted") return yield* undone(of, { _tag: "Reverted", hash });
  const own = executions(of.safe, receipt.logs);
  const found = own.find((execution) => execution.of === of.safeTxHash);
  return (found ?? (of.signedBy === undefined ? own.at(-1) : undefined))?.outcome ?? open;
});

/** What became of a transaction of a Safe. */
export const outcome = (of: Sent): Asked => {
  const { asked, execution } = of;
  if (asked !== undefined) return unseen(of);
  if (execution === undefined) return inLogs(of);
  if (execution._tag === "Transactions") return inReceipt(of, execution.hashes[0]!);
  return Option.match(read(execution), {
    // a sender of its own kind: the node knows nothing of its handle, and the logs what it did
    onNone: () => unseen(of),
    // a Safe that owns this one: what became of the transaction it executes this one with
    onSome: (owner) =>
      Effect.flatMap(outcome(owner), (found) => {
        if (found._tag === "Open") return Effect.succeed(open);
        return found._tag === "Executed" ? inReceipt(of, found.hash) : undone(of, found);
      }),
  });
};
