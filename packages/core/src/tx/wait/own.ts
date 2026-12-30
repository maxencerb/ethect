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
import { RAN, rangeOf, reasonIn, succeededIn, unwrapped } from "../../erc4337/operation/logs.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Known } from "../declared.ts";

/** The part of an account in a transaction. */
export interface Own {
  readonly receipt: Receipt.Receipt;
  /** Why its calls were undone, when nothing of it was made. */
  readonly why?: Pick<Known, "data" | "undone">;
}

const ENTRY_POINTS = [v06, v07, v08, v09];

const isEntryPoint = (address: Address.Address | null | undefined) =>
  ENTRY_POINTS.some((one) => one.address === address);

/**
 * Whether it is the bundle of somebody else, and reverted as a whole. One whose calls revert does not do
 * that, so nothing says how its operations end: they may be in another bundle, which can be why this one
 * reverted.
 */
export const isUnrun = ({ from, status, to }: Receipt.Receipt, account: Address.Address): boolean =>
  status === "reverted" && from !== account && isEntryPoint(to);

/** From the entry point 0.7. Before it, nothing tells a paymaster that reverts after the calls. */
const UNPAID = "The calls ran, and were undone: the paymaster could not take its due after them";

export const ownOf = (receipt: Receipt.Receipt, account: Address.Address): Own => {
  const from = account.toLowerCase();
  if (receipt.from === from) return { receipt };
  const ran = receipt.logs.flatMap(({ address, topics: [event, hash, sender], data }) => {
    const isIts = event === RAN && sender?.slice(26) === from.slice(2) && isEntryPoint(address);
    const isDone = isIts ? succeededIn(data) : undefined;
    if (isDone === undefined) return [];
    const range = rangeOf(receipt.logs, address, hash as Hash.Hash)!;
    const logs = receipt.logs.slice(range.from, range.to);
    // the entry point says why it undid an operation before it says that it ran
    const said = reasonIn(logs.find((log) => log.address === address && log.topics[1] === hash));
    const reason = unwrapped(said ?? "0x");
    const undone = said !== undefined && reason !== said && { undone: UNPAID };
    return [{ logs, why: isDone ? undefined : { data: reason, ...undone } }];
  });
  if (ran.length === 0) return { receipt };
  const why = ran.every((one) => one.why !== undefined) ? ran[0]!.why : undefined;
  return { receipt: { ...receipt, logs: ran.flatMap(({ logs }) => logs) }, ...(why && { why }) };
};
