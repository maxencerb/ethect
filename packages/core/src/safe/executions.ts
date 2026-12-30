/**
 * What a Safe leaves on the chain each time it runs a transaction: one log, which has the hash that its
 * owners signed, and takes one nonce.
 *
 * ```text
 * ExecutionSuccess(bytes32 txHash, uint256 payment)   its calls were made
 * ExecutionFailure(bytes32 txHash, uint256 payment)   they failed, and the nonce is used all the same
 *
 * the hash   in a topic from 1.4.1 on, and first in the data in 1.3.0
 * ```
 *
 * The topics are written here, and not taken from `Safe.Contract`: an app in Safe{Wallet} reads these
 * logs, and nothing else of the contract. The tests hold them to it.
 */
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Log from "../rpc/shapes/chain/Log.ts";

export const SUCCESS =
  "0x442e715f626346e8c54381002da614f62bee8d27386535b2521ec8540898556e" as Hash.Hash;
export const FAILURE =
  "0x23428b18acfb3ea64b08dc0c1d296ea9c09702c09083ca5272e64d115b687d23" as Hash.Hash;

/** The topics of these logs. */
export const RAN = [[SUCCESS, FAILURE]] as const;

/** One transaction that a Safe ran: the hash its owners signed, and what became of it. */
export interface Execution {
  readonly of: string;
  readonly block: bigint;
  /** What became of it, and the transaction that ran it. */
  readonly outcome: { readonly _tag: "Executed" | "Failed"; readonly hash: Hash.Hash };
}

/** The executions of a Safe among logs, in their order. */
export const executions = (
  safe: Address.Address,
  logs: ReadonlyArray<Log.Log>,
): ReadonlyArray<Execution> =>
  logs.flatMap(({ address, blockNumber: block, data, topics, transactionHash: hash }) => {
    const [topic, of = data.slice(0, 66)] = topics;
    const isOne = address === safe && (topic === SUCCESS || topic === FAILURE);
    if (!isOne || block === null || hash === null) return [];
    return [{ of, block, outcome: { _tag: topic === SUCCESS ? "Executed" : "Failed", hash } }];
  });
