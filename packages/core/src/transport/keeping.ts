/**
 * What a read that will be kept asks of a transport: to be surer of its answer than for one that is
 * given and forgotten. A wallet can be moved to another chain while it answers, and an answer of
 * that chain would then be given for as long as it is kept.
 *
 * ```text
 * the memory of a function    says that the answer is to be kept, around its lookup
 * a batch                     asks for all its reads as soon as one is to be kept
 * a wallet, for a chain       says its chain once more, after its answer. One that does not say its
 *                             chain is doubted: its answer is given, and not kept
 * any other transport         takes no notice
 * ```
 */
import { Context } from "effect";

/** What came of the answers that are to be kept. */
export interface Kept {
  /** Whether nobody could say of which chain an answer is: it is not kept. */
  doubted: boolean;
}

/** Reference: that what is asked is to be kept, and by whom. It is said inside the library only. */
export const Keeping: Context.Reference<Kept | undefined> = Context.Reference<Kept | undefined>(
  "@ethect/core/Transport/Keeping",
  { defaultValue: () => undefined },
);
