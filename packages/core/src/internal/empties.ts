/**
 * What the empty transactions of a send took of its `maxFee`: those that take a nonce nobody else
 * will. They pay for no call and have no receipt that the send reads, so `Tx.send` counts them for the
 * parts that come after.
 */
import { Context } from "effect";

/** What is left of a maximum for one more, and what takes it. */
export interface Room {
  /** `undefined` when there is no maximum. */
  readonly left: () => bigint | undefined;
  /** `false`, and nothing is taken, when it is not there any more. */
  readonly take: (fee: bigint) => boolean;
}

/** What those of one signature took, at the most. Once it `isOver`, no more of them goes out. */
export interface Taken {
  taken: bigint;
  isOver: boolean;
}

/** Where a signer writes it. Only `Tx.send` sets it, one for each signature. */
export const Empties: Context.Reference<Taken | undefined> = Context.Reference<Taken | undefined>(
  "@ethect/core/Signer/Empties",
  { defaultValue: () => undefined },
);
