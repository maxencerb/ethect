/** The service of a queue, apart from the layers that give it. */
import { Context, type Effect } from "effect";
import type { SafeQueueError } from "../../internal/safeError.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type { Entry, Queued } from "../SafeQueue.ts";

/** Where the transactions of a Safe wait for its owners. */
export class SafeQueue extends Context.Service<
  SafeQueue,
  {
    /**
     * Keeps a transaction, or adds the signatures that are new to the one it has. A failure says
     * that it does not have it: when it may, since an answer was lost, the failure has
     * `mayHaveIt: true`. It answers what it did with it.
     */
    readonly put: (entry: Entry) => Effect.Effect<Queued, SafeQueueError>;
    /** The transaction of a hash, or `NotFound`. */
    readonly get: (of: {
      readonly safe: Address.Address;
      readonly chainId: number;
      readonly safeTxHash: Hash.Hash;
    }) => Effect.Effect<Entry, SafeQueueError>;
    /** Those that were not executed. It may give more of them: `Safe.waiting` asks the Safe. */
    readonly waiting: (of: {
      readonly safe: Address.Address;
      readonly chainId: number;
    }) => Effect.Effect<ReadonlyArray<Entry>, SafeQueueError>;
  }
>()("@ethect/core/SafeQueue") {}
