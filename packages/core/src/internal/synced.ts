/**
 * What `Tx.send` holds between its submit and its wait, so that a receipt that came in the answer
 * of a send is not asked for again. The signers that sign here read it where they hand over what
 * they signed (`signer/local/deliver.ts`), and the wait at its first look (`tx/wait/follow.ts`).
 */
import { Context, Effect } from "effect";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { Transport } from "../transport/service.ts";
import type * as Tx from "../tx/Tx.ts";

export interface Synced {
  /** The receipts that came, until the wait takes them. */
  readonly receipts: Map<Hash.Hash, Receipt.Receipt>;
  /**
   * How the bytes go to the node the first time, when it is to answer with the receipt. Not to one
   * that is known not to have the method.
   */
  readonly first?: Effect.Effect<Tx.Broadcast["send"] | undefined, never, Transport> | undefined;
}

export const Synced: Context.Reference<Synced | undefined> = Context.Reference<Synced | undefined>(
  "@ethect/core/Tx/Synced",
  { defaultValue: () => undefined },
);

/**
 * For what is not to wait for a block: the transactions before the last one, a nonce that is filled,
 * and those of a signer whose waits read something else than a receipt.
 */
export const withoutSync: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R> =
  Effect.updateService(Synced, (synced) => synced && { receipts: synced.receipts });

/** The receipt that came for a transaction. It is taken once: the next look asks the node. */
export const handed = (hash: Hash.Hash): Effect.Effect<Receipt.Receipt | undefined> =>
  Effect.map(Synced, (synced) => {
    const receipt = synced?.receipts.get(hash);
    synced?.receipts.delete(hash);
    return receipt;
  });
