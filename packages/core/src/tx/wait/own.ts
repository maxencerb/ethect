/**
 * What an account did in a transaction that another one sent. The wallet of a contract account names
 * the transaction of a bundler: it is a success when the operation of this account reverted, and it has
 * the operations of other people, with their logs.
 *
 * ```text
 * the account sent it itself              the receipt as it is
 * an entry point ran operations of it     the logs of these alone. When all of them reverted, what the
 *                                         entry point says of it
 * anything else                           the receipt as it is: a relayer, whose wallet alone knows more
 * ```
 *
 * Any contract can log an event that looks like the one of an entry point: only the four that are known
 * are believed.
 */
import { v06, v07, v08, v09 } from "../../erc4337/EntryPoint.ts";
import { outcomeOf, RAN } from "../../erc4337/operation/logs.ts";
import { undoneBy } from "../../erc4337/operation/undone.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Known } from "../declared.ts";

/** The part of an account in a transaction. */
export interface Own {
  readonly receipt: Receipt.Receipt;
  /** What its calls reverted with, when nothing of it was made. */
  readonly undone?: Pick<Known, "data" | "undone">;
}

const ENTRY_POINTS = [v06, v07, v08, v09];

export const ownOf = (receipt: Receipt.Receipt, account: Address.Address): Own => {
  const from = account.toLowerCase();
  if (receipt.from === from) return { receipt };
  const ran = receipt.logs.flatMap(({ address, topics: [event, hash, sender] }) => {
    const entryPoint = ENTRY_POINTS.find((one) => one.address === address);
    const isIts = event === RAN && sender?.slice(26) === from.slice(2);
    const outcome =
      entryPoint && isIts ? outcomeOf(receipt.logs, address, hash as Hash.Hash) : undefined;
    return outcome === undefined ? [] : [{ entryPoint: entryPoint!, outcome }];
  });
  const [first] = ran;
  if (first === undefined) return { receipt };
  const logs = ran.flatMap(({ outcome }) => receipt.logs.slice(outcome.logs.from, outcome.logs.to));
  const own = { receipt: { ...receipt, logs } };
  if (ran.some(({ outcome }) => outcome.success)) return own;
  const { entryPoint, outcome } = first;
  return { ...own, undone: undoneBy(entryPoint, outcome) ?? { data: outcome.data } };
};
