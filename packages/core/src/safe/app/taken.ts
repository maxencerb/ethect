/**
 * What took the nonce of a transaction that Safe{Wallet} calls cancelled, on the node of the page
 * around.
 *
 * Safe's service says "cancelled" once the Safe is past the nonce and the service has not seen the
 * transaction run. It says the same, for a while, of one that was executed a moment ago. An app
 * that believed it would have its user pay again.
 *
 * ```text
 * eth_blockNumber         the latest block. The settled one is 10 before it: a reorg could put this
 *                         transaction in the place of the other
 * eth_call nonce()        at the settled block
 *   not past the nonce      eth_getLogs, of the blocks after it: the transaction ran, or nothing is
 *                           said yet
 *   past it                 eth_getLogs, from the settled block back: 1,000 blocks, then 8 times as
 *                           many each time. Each execution takes one nonce and leaves one log, so the
 *                           one that took this nonce is found by counting
 * ```
 *
 * Its own log is looked for first, in all that is read: it ran, wherever counting leads. Counting alone
 * proves nothing. One transaction can run several of the Safe, one inside another, and the inner one
 * leaves its log first. A node can be behind with its logs, and say nothing of it. So what is found by
 * counting is a hint, of all that ran in one transaction, and `status.ts` has it proven.
 */
import { Effect } from "effect";
import { execute } from "../../call/direct.ts";
import { logsIn } from "../../events/criteria.ts";
import { ask } from "../../internal/ask.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { blockNumber } from "../../rpc/namespaces/eth/client.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { SETTLED } from "../../tx/wait/signs.ts";

/** `nonce()` */
const NONCE = "0xaffed0e0";
/** `ExecutionSuccess(bytes32 txHash, uint256 payment)`: the topic of the event, hashed. */
export const SUCCESS =
  "0x442e715f626346e8c54381002da614f62bee8d27386535b2521ec8540898556e" as Hash.Hash;
/** `ExecutionFailure(bytes32 txHash, uint256 payment)`: the calls failed, and the nonce is used. */
export const FAILURE =
  "0x23428b18acfb3ea64b08dc0c1d296ea9c09702c09083ca5272e64d115b687d23" as Hash.Hash;

/** A transaction of a Safe, by what its owners sign and the nonce it is for. */
interface Of {
  readonly safe: Address.Address;
  readonly safeTxHash: Hash.Hash;
  readonly nonce: number;
}

/** What became of a transaction that ran, and the transaction that ran it. */
interface Ran {
  readonly _tag: "Executed" | "Failed";
  readonly hash: Hash.Hash;
}

/** What took the nonce: the transaction itself, or it seems another one, which is one of these. */
export type Taken = Ran | { readonly _tag: "Other"; readonly by: ReadonlyArray<string> };

/** An execution of the Safe: of which of its transactions, and what became of that one. */
interface Execution {
  readonly of: string;
  readonly became: Ran;
}

/** The executions of a Safe in these blocks, in order. */
const executions = (safe: Address.Address, fromBlock: bigint, toBlock: bigint) =>
  Effect.map(
    logsIn({ address: safe, topics: [[SUCCESS, FAILURE]] }, { fromBlock, toBlock }),
    (logs) =>
      logs.flatMap(({ address, data, topics, transactionHash: hash }): ReadonlyArray<Execution> => {
        const _tag = topics[0] === SUCCESS ? "Executed" : "Failed";
        // the hash is in a topic from 1.4.1 on, and first in the data before
        return address === safe && hash !== null
          ? [{ of: topics[1] ?? data.slice(0, 66), became: { _tag, hash } }]
          : [];
      }),
  );

/** What became of a transaction, when it is among these. */
const own = (found: ReadonlyArray<Execution>, safeTxHash: Hash.Hash) =>
  found.find(({ of }) => of === safeTxHash)?.became;

/**
 * The transaction itself, or what ran with the execution that is so many from the end of those before a
 * block, that block included.
 */
const back = (
  of: Of,
  count: number,
  toBlock: bigint,
  width: bigint,
): Effect.Effect<Taken | undefined, Error, Transport> => {
  const from = toBlock >= width ? toBlock - width + 1n : 0n;
  return Effect.flatMap(executions(of.safe, from, toBlock), (found) => {
    const itself = own(found, of.safeTxHash);
    if (itself !== undefined) return Effect.succeed(itself);
    if (found.length < count && from > 0n) {
      return back(of, count - found.length, from - 1n, width * 8n);
    }
    const hash = found.at(-count)?.became.hash;
    const by = found.filter(({ became }) => became.hash === hash).map((one) => one.of);
    return Effect.succeed(by.length === 0 ? undefined : { _tag: "Other", by });
  });
};

/** What took the nonce of a transaction. Nothing while the node does not say it, or fails. */
export const taken: (of: Of) => Effect.Effect<Taken | undefined, never, Transport> =
  Effect.fnUntraced(
    function* (of) {
      const { nonce, safe, safeTxHash } = of;
      const latest = yield* ask(blockNumber());
      const settled = latest - SETTLED;
      // the nonce the Safe had once that block was over: how many it has used by then
      const used =
        settled < 0n
          ? 0
          : Number(yield* execute({ to: safe, data: NONCE, block: settled, batch: false }));
      if (used > nonce) return yield* back(of, used - nonce, settled, 1_000n);
      return own(yield* executions(safe, settled < 0n ? 0n : settled + 1n, latest), safeTxHash);
    },
    Effect.orElseSucceed(() => undefined),
  );
