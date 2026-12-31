/**
 * From the hash that the owners sign to the transaction it is of, executed or not.
 *
 * ```text
 * SafeQueue.get     the transaction, with the signatures of its owners, each checked. It is
 *                   hashed again
 *   the nonce of the Safe is not past it    that is all
 * eth_getLogs       the executions of the Safe, from the last one back, until one has the hash. In
 *                   more and more blocks at once, and never further than the first nonce it looks for
 * eth_getTransactionByHash                  when no queue has it: the transaction that executed it
 *   its calldata    execTransaction(…), wherever it is in it: a relayer, a batch or another Safe may
 *                   have sent it. Its fields count when they have the hash. Its signatures are read
 * ```
 *
 * Each nonce that was used left one log. When fewer are found, and none has the hash, nothing says that
 * the Safe did not execute it: a node may have let go of its old logs, and give an empty list.
 *
 * It says where its executions are counted from, for `Safe.status`: the block before the one that
 * executed it. For one that another took the place of, that is asked of the node, at older blocks:
 * a count of the logs would prove nothing when one of them is missing.
 */
import { Effect, Result } from "effect";
import { decodeParameters } from "../abi/codec/parameters.ts";
import { TypeId } from "../contract/internal/function.ts";
import * as Bytes from "../crypto/bytes.ts";
import { between } from "../events/range.ts";
import { ask } from "../internal/ask.ts";
import { chainId } from "../internal/chainId.ts";
import { SafeError, SafeQueueError } from "../internal/safeError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import { getTransactionByHash } from "../rpc/namespaces/eth/transactions.ts";
import type * as Transport from "../transport/service.ts";
import { besideSend } from "../tx/unsent.ts";
import { nonceAt, type Reads, type Standing, standing } from "./account.ts";
import { confirmed } from "./confirmations.ts";
import { Contract } from "./contract.ts";
import { type Execution, executions, RAN } from "./executions.ts";
import { bytesOf, type Of } from "./hash.ts";
import type * as Safe from "./Safe.ts";
import { SafeQueue } from "./queue/service.ts";
import { unpack } from "./signatures.ts";
import { of, ofEntry, sinceOf } from "./transaction.ts";

type Since = Safe.Transaction["since"];

/** How many blocks are looked through first. Four times as many each time after. */
const FIRST = 2_000n;

/** How many of these executions the nonce of the Safe counts: one may be newer than it. */
const counted = (all: ReadonlyArray<Execution>, now: Standing): number =>
  all.filter(({ block }) => block <= now.block).length;

/**
 * The executions of a Safe, from the last one back to the one of a hash. When none has it, all of
 * those from the nonce `least` on.
 */
const back: (
  safe: Address.Address,
  safeTxHash: Hash.Hash,
  least: number,
  now: Standing,
) => Effect.Effect<ReadonlyArray<Execution>, Transport.Error, Transport.Transport> =
  Effect.fnUntraced(function* (safe, safeTxHash, least, now) {
    let all: ReadonlyArray<Execution> = [];
    let to: bigint | "latest" = "latest";
    for (let end = now.block, width = FIRST; ; width *= 4n) {
      const from: bigint = end > width ? end - width : 0n;
      const logs = yield* between({ address: safe, topics: RAN }, from, to);
      all = [...executions(safe, logs), ...all];
      const isDone =
        from === 0n ||
        all.some((one) => one.of === safeTxHash) ||
        counted(all, now) >= now.nonce - least;
      if (isDone) return all;
      end = from - 1n;
      to = end;
    }
  });

/**
 * The Safe before the block of an execution, when these are all that come after it, and the nonces
 * it used in that block. The logs do not say which is whose: a transaction that the Safe runs
 * inside another of its own has its log first, and the later nonce.
 */
const beforeBlock = (
  all: ReadonlyArray<Execution>,
  found: Execution,
  now: Standing,
): { readonly since: Since; readonly nonces: ReadonlyArray<number> } => {
  const first = all.findIndex(({ block }) => block === found.block);
  const nonce = now.nonce - counted(all, now) + first;
  const inBlock = all.filter(({ block }) => block === found.block);
  return {
    since: { block: found.block - 1n, nonce },
    nonces: inBlock.map((_, index) => nonce + index),
  };
};

/**
 * A block at which the Safe had not used a nonce yet, and the nonce it had there: asked at blocks
 * twice as far each time. A node without its old states does not say, and every execution counts.
 */
const beforeNonce: (
  safe: Address.Address,
  nonce: number,
  now: Standing,
) => Effect.Effect<Since, Transport.Error, Reads> = Effect.fnUntraced(function* (safe, nonce, now) {
  for (let distance = 64n; distance < now.block; distance *= 2n) {
    const then = yield* nonceAt(safe, now.block - distance).pipe(
      Effect.catchTag(["RpcError", "SafeError"], () => Effect.succeed(undefined)),
    );
    if (then === undefined) break;
    if (then.nonce <= nonce) return then;
  }
  return { block: 0n, nonce: 0 };
});

const SELECTOR = "6a761202";
const { inputs } = Contract.execTransaction[TypeId];

type Executed = readonly [
  to: Address.Address,
  value: bigint,
  data: Hex.Hex,
  operation: bigint,
  safeTxGas: bigint,
  baseGas: bigint,
  gasPrice: bigint,
  gasToken: Address.Address,
  refundReceiver: Address.Address,
  signatures: Hex.Hex,
];

/**
 * The transaction of a hash in the calldata of the one that executed it, wherever it is there. The
 * calldata does not have its nonce: it is the one of `nonces` that gives the hash.
 */
const inCalldata = (
  { safe, chainId }: Of,
  safeTxHash: Hash.Hash,
  nonces: ReadonlyArray<number>,
  since: Since,
  input: Hex.Hex,
): Safe.Transaction | undefined => {
  // once: whoever sent it may have written the selector thousands of times before the call
  const bytes = Bytes.fromDigits(input, 2);
  for (let at = input.indexOf(SELECTOR, 2); at !== -1; at = input.indexOf(SELECTOR, at + 1)) {
    // the digits of two halves of bytes are no selector
    if (at % 2 !== 0) continue;
    const read = decodeParameters(inputs, bytes.subarray((at + SELECTOR.length) / 2 - 1));
    if (Result.isFailure(read)) continue;
    const [to, value, data, operation, safeTxGas, baseGas, gasPrice, gasToken, refundReceiver, by] =
      read.success as unknown as Executed;
    const fields = {
      to,
      value,
      data,
      operation: Number(operation) === 1 ? "delegatecall" : "call",
      safeTxGas,
      baseGas,
      gasPrice,
      gasToken,
      refundReceiver,
    } as const;
    for (const nonce of nonces) {
      const hashed = { safe, chainId, fields: { ...fields, nonce } };
      const made = Result.getOrUndefined(of(hashed, { since }));
      if (made?.safeTxHash !== safeTxHash) continue;
      const signed = Result.getOrUndefined(bytesOf(made));
      return { ...made, confirmations: signed === undefined ? [] : unpack(signed, by) };
    }
  }
  return undefined;
};

/** The transaction of a hash, executed or not. */
export const get: (
  safe: Address.Address,
  safeTxHash: Hash.Hash,
) => Effect.Effect<
  Safe.Transaction,
  SafeError | SafeQueueError | Transport.Error,
  SafeQueue | Reads
> = Effect.fnUntraced(function* (safe, safeTxHash) {
  const of = { safe, chainId: yield* chainId };
  const queue = yield* SafeQueue;
  const [now, queued] = yield* Effect.all(
    [standing(safe), Effect.result(queue.get({ ...of, safeTxHash }))],
    { concurrency: 2 },
  );
  const read = Result.flatMap(queued, (entry) =>
    ofEntry({ ...of, safeTxHash }, entry, sinceOf(now)),
  );
  const kept = Result.getOrUndefined(read);
  // whoever may write to the queue can put a signature there
  const known = kept && { ...kept, confirmations: yield* confirmed(kept, now) };
  if (known !== undefined && known.fields.nonce >= now.nonce) return known;

  const all = now.nonce === 0 ? [] : yield* back(safe, safeTxHash, known?.fields.nonce ?? 0, now);
  const found = all.find((execution) => execution.of === safeTxHash);
  if (known !== undefined) {
    const { nonce } = known.fields;
    const since =
      found === undefined
        ? yield* beforeNonce(safe, nonce, now)
        : beforeBlock(all, found, now).since;
    return { ...known, since };
  }
  if (found !== undefined) {
    const { nonces, since } = beforeBlock(all, found, now);
    const { hash } = found.outcome;
    const by = yield* ask(getTransactionByHash(hash));
    const made = by && inCalldata(of, safeTxHash, nonces, since, by.input ?? "0x");
    if (made) return made;
    return yield* new SafeError({
      reason: { _tag: "Unreadable" },
      message: `The Safe ${safe} executed ${safeTxHash} in the transaction ${hash}, whose data does not hold its fields: a contract made them, and no queue has them`,
    });
  }
  // what the queue said, when it did more than not have it
  if (Result.isFailure(queued) && queued.failure.reason._tag === "NotFound") {
    const missing = now.nonce - counted(all, now);
    if (missing > 0) {
      return yield* new SafeQueueError({
        reason: { _tag: "LogsMissing", executions: missing },
        message: `The queue does not have ${safeTxHash}, and the Safe ${safe} may have executed it: this node does not have the logs of ${missing} of its ${now.nonce} executions. Do not propose the payment again before you asked a node that keeps them`,
      });
    }
    return yield* new SafeQueueError({
      reason: { _tag: "NotFound" },
      message: `The queue does not have ${safeTxHash}, and the Safe ${safe} did not execute it`,
    });
  }
  return yield* Effect.fromResult(read);
}, besideSend);
