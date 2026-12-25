/**
 * From the hash that the owners sign to the transaction it is of, executed or not.
 *
 * ```text
 * SafeQueue.get     the transaction, with the signatures it has. It is hashed again
 *   the nonce of the Safe is not past it    that is all
 * eth_getLogs       the executions of the Safe, from the last one back, until one has the hash. In
 *                   more and more blocks at once, and never further than the first nonce it looks for
 * eth_getTransactionByHash                  when no queue has it: the transaction that executed it
 *   its calldata    execTransaction(…), wherever it is in it: a relayer, a batch or another Safe may
 *                   have sent it. Its fields count when they have the hash. Its signatures are read
 * ```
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
import { nonceAt, type Reads, type Standing, standing } from "./account.ts";
import { Contract } from "./contract.ts";
import { bytesOf, type Of } from "./hash.ts";
import { type Execution, executions, RAN } from "./outcome.ts";
import type * as Safe from "./Safe.ts";
import { SafeQueue } from "./queue/service.ts";
import { unpack } from "./signatures.ts";
import { of, ofEntry, sinceOf } from "./transaction.ts";

type Since = Safe.Transaction["since"];

/** How many blocks are looked through first. Four times as many each time after. */
const FIRST = 2_000n;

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
        all.filter(({ block }) => block <= now.block).length >= now.nonce - least;
      if (isDone) return all;
      end = from - 1n;
      to = end;
    }
  });

/** The nonce of the Safe before the block of an execution, when these are all that come after it. */
const beforeBlock = (
  all: ReadonlyArray<Execution>,
  found: Execution,
  now: Standing,
): { readonly since: Since; readonly nonce: number } => {
  const known = all.filter(({ block }) => block <= now.block).length;
  // the nonce of the first one of them, and from there one each
  const nonce = now.nonce - known + all.indexOf(found);
  const inBlock = all.slice(0, all.indexOf(found)).filter(({ block }) => block === found.block);
  return { nonce, since: { block: found.block - 1n, nonce: nonce - inBlock.length } };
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

/** The transaction of a hash in the calldata of the one that executed it, wherever it is there. */
const inCalldata = (
  { safe, chainId }: Of,
  safeTxHash: Hash.Hash,
  nonce: number,
  since: Since,
  input: Hex.Hex,
): Safe.Transaction | undefined => {
  for (let at = input.indexOf(SELECTOR, 2); at !== -1; at = input.indexOf(SELECTOR, at + 1)) {
    // the digits of two halves of bytes are no selector
    if (at % 2 !== 0) continue;
    const digits = `0x${input.slice(at + SELECTOR.length)}` as Hex.Hex;
    const read = decodeParameters(inputs, Bytes.fromDigits(digits, 2));
    if (Result.isFailure(read)) continue;
    const [to, value, data, operation, safeTxGas, baseGas, gasPrice, gasToken, refundReceiver, by] =
      read.success as unknown as Executed;
    const made = Result.getOrUndefined(
      of(
        {
          safe,
          chainId,
          fields: {
            to,
            value,
            data,
            operation: Number(operation) === 1 ? "delegatecall" : "call",
            safeTxGas,
            baseGas,
            gasPrice,
            gasToken,
            refundReceiver,
            nonce,
          },
        },
        { since },
      ),
    );
    if (made?.safeTxHash !== safeTxHash) continue;
    const bytes = Result.getOrUndefined(bytesOf(made));
    return { ...made, confirmations: bytes === undefined ? [] : unpack(bytes, by) };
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
  const known = Result.getOrUndefined(read);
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
    const { nonce, since } = beforeBlock(all, found, now);
    const { hash } = found.outcome;
    const by = yield* ask(getTransactionByHash(hash));
    const made = by && inCalldata(of, safeTxHash, nonce, since, by.input ?? "0x");
    if (made) return made;
    return yield* new SafeError({
      reason: { _tag: "Unreadable" },
      message: `The Safe ${safe} executed ${safeTxHash} in the transaction ${hash}, whose data does not hold its fields: a contract made them, and no queue has them`,
    });
  }
  // what the queue said, when it did more than not have it
  if (Result.isFailure(queued) && queued.failure.reason._tag === "NotFound") {
    return yield* new SafeQueueError({
      reason: { _tag: "NotFound" },
      message: `The queue does not have ${safeTxHash}, and the Safe ${safe} did not execute it, as far as the logs of the node say`,
    });
  }
  return yield* Effect.fromResult(read);
});
