import { Effect } from "effect";
import type { Signer } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

/** Waits for a lock that all the tabs of the wallet share. Gives what lets go of it. */
const lock = (name: string) =>
  Effect.callback<() => void>((resume) => {
    const held = () => new Promise<void>((release) => resume(Effect.succeed(release)));
    void navigator.locks.request(name, held);
  });

/**
 * One transaction at a time, whichever tab sends it, at the nonce the node counts next.
 *
 * Until the signer reads that count when `Tx.Broadcast` is replaced, as `activity.ts` does: with a
 * counter of its own, a tab takes the nonce of a payment another tab has just sent, and replaces it.
 */
export const nonces: Signer.Nonces = {
  use: (account, chainId, send) =>
    Effect.acquireUseRelease(
      lock(`nonce:${chainId}:${account}`),
      () =>
        Eth.getTransactionCount(account, "pending").pipe(
          Effect.catchTag("CodecError", Effect.die), // a node that answers no number is broken
          Effect.flatMap(send),
        ),
      (release) => Effect.sync(release),
    ),
};
