/**
 * Whether what reverted can still run. Anybody can take a signature out of a transaction that reverted,
 * and use it while its nonce is free. `Tx.sendOnce` listens, and signs nothing else until then. The
 * signer of a Safe says it each time it is asked where a handle stands: `safe/signer.ts`.
 */
import { Context } from "effect";

/**
 * A nonce: it can run, at that one. "used": something took its nonce, and nobody knows yet whether it
 * was this. "never": it is over.
 */
export type Runs = number | "used" | "never";

export const Runs: Context.Reference<((id: string, runs: Runs) => void) | undefined> =
  Context.Reference<((id: string, runs: Runs) => void) | undefined>("@ethect/core/Tx/Runs", {
    defaultValue: () => undefined,
  });
