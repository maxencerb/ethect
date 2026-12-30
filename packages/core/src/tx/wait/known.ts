/**
 * What a node knows of a transaction, `eth_getTransactionByHash(hash)`: who sent it, at which
 * nonce, what it carries, and the block it is in.
 */
import { Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { type Carried, contentOf } from "../../internal/content.ts";
import { isOf } from "../../internal/isOf.ts";
import * as Lookout from "../../internal/lookout.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Transaction from "../../rpc/shapes/chain/Transaction.ts";
import type { Error, Transport } from "../../transport/service.ts";

/** What a transaction carries, as one hash. */
export interface Content {
  readonly hash: Hash.Hash;
  /** Whether that is all it carries. One of a type this library does not know may carry more. */
  readonly whole: boolean;
}

/** Who sent a transaction, and at which nonce. */
export interface Sent {
  readonly from: Address.Address;
  readonly nonce: number;
  /** What it carries, when it is known. */
  readonly content?: Content | undefined;
  /** The others its signer sent at that nonce, in its place: more fees, or a cancellation. */
  readonly others?: ReadonlyArray<Hash.Hash>;
}

/** Whether a type has no name here: it is its byte. */
const isUnknown = (type: string) => type.startsWith("0x");

/**
 * What a transaction of the node carries. None when it does not say: a type this library does not
 * know may hold a list of calls in fields of its own, and leave these three out.
 *
 * geth writes them all the same for such a type, as a contract made from no code. It says
 * nothing either, or any two of them would be the same transaction.
 */
export const carriedBy = (transaction: Transaction.Transaction): Carried | undefined => {
  const { type, to, input, value } = transaction;
  if (to === undefined || input === undefined || value === undefined) return undefined;
  if (isUnknown(type) && to === null && input === "0x") return undefined;
  return {
    ...(to !== null && { to }),
    data: input,
    value,
    ...("blobVersionedHashes" in transaction && {
      blobVersionedHashes: transaction.blobVersionedHashes,
    }),
    ...("authorizationList" in transaction && {
      authorizationList: transaction.authorizationList,
    }),
  };
};

/**
 * A transaction of the node, as what a wait keeps of it. None for one that does not say its
 * nonce, or what it carries: both are of a type this library does not know, whose nonce, when it
 * has one, may not be the one `eth_getTransactionCount` counts. Tempo's accounts have many.
 */
export const sentBy = (
  transaction: Transaction.Transaction,
): (Sent & { readonly content: Content }) | undefined => {
  const { from, nonce, type } = transaction;
  const carried = carriedBy(transaction);
  if (nonce === undefined || carried === undefined) return undefined;
  return { from, nonce, content: { hash: contentOf(carried), whole: !isUnknown(type) } };
};

/** What a node knows of a transaction. */
export interface Known {
  readonly sent: ReturnType<typeof sentBy>;
  /** The number of the block it is in. */
  readonly block: bigint | undefined;
}

/** What is known of one that the node answers about with another: that it is not said to be gone. */
const unsaid: Known = { sent: undefined, block: undefined };

/** None when the node does not know the transaction. */
export const knownOf = (hash: Hash.Hash): Effect.Effect<Known | undefined, Error, Transport> =>
  Effect.map(ask(getTransactionByHash(hash)), (transaction) => {
    if (transaction === null) return undefined;
    if (!isOf(hash, transaction.hash)) return unsaid;
    return { sent: sentBy(transaction), block: transaction.blockNumber ?? undefined };
  });

/**
 * Whether the node knows a transaction, or one that its signer sent in its place, or whatever else
 * waits at its nonce. One of the two is mined there, and says what became of the other.
 *
 * A pending has the hashes of what it replaced, and not of what replaces it: the signer that sent
 * that one from this program has it. Nobody here has the hash of one from a wallet or another
 * program. The node counts it, up to the first nonce it misses: it does not see one above that.
 */
export const isKnown = Effect.fnUntraced(function* ({
  hash,
  sent,
}: {
  readonly hash: Hash.Hash;
  readonly sent?: Sent | undefined;
}): Effect.fn.Return<boolean, Error, Transport> {
  const kept = sent === undefined ? [] : yield* Lookout.keptAt(sent.from, sent.nonce);
  for (const one of new Set([hash, ...(sent?.others ?? []), ...kept])) {
    if ((yield* knownOf(one)) !== undefined) return true;
  }
  if (sent === undefined) return false;
  return (yield* ask(getTransactionCount(sent.from, "pending"))) > sent.nonce;
});
