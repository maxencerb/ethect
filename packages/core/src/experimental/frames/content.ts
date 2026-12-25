/**
 * What the calls of a frame transaction do, as one hash. Two transactions of an account with the
 * same one make the same calls: the fees, the gas, the time limit and the proofs are left out. One
 * call has the hash it has in an ordinary transaction.
 */
import { contentOf } from "../../internal/content.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Transaction from "../../rpc/shapes/chain/Transaction.ts";
import { carriedBy, sentBy } from "../../tx/wait/known.ts";

interface Framed {
  readonly sender: Address.Address;
  readonly frames: ReadonlyArray<{
    readonly mode: string;
    readonly target?: Address.Address | undefined;
    readonly data: Hex.Hex;
    readonly value: bigint;
  }>;
}

/** Of a frame transaction. The other frames make no call of the account. */
export const ofFrames = ({ sender, frames }: Framed): Hash.Hash => {
  const [first, ...others] = frames
    .filter(({ mode }) => mode === "sender")
    .map(({ target = sender, data, value }) => contentOf({ to: target, data, value }));
  return first !== undefined && others.length === 0
    ? first
    : Hash.keccak256Utf8([first, ...others].join());
};

/**
 * Of a transaction of another type, and whether that is all it does. None when the node does not
 * say. What it authorizes is left out: its call is made all the same.
 */
export const ofOther = (transaction: Transaction.Transaction) => {
  const carried = carriedBy(transaction);
  if (carried === undefined) return undefined;
  const { to, data, value } = carried;
  return {
    hash: contentOf({ to, data, value }),
    whole: sentBy(transaction)?.content.whole === true,
  };
};
