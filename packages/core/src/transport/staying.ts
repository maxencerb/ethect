/**
 * The chain of what is asked now. A wallet given for no chain is on whichever chain its user has it on, and
 * they move it while a program asks. The same account has another count of transactions on the next chain:
 * read there, it says that a payment which is on its way was replaced, and whoever believes it pays twice.
 *
 * ```text
 * a wait, a status             says the chain of what it asks about, around all that it asks
 * a wallet given for a chain   says that one, around every request
 * a wallet                     says its chain with each request. On another one, the request fails
 * any other transport          takes no notice: it stays where it is
 * ```
 */
import { Context } from "effect";

/** A chain that a wallet has to be on. */
export interface Stay {
  readonly id: number;
  /** Of the one that the wallet was given for. */
  readonly name?: string;
}

/** Reference: the chain of what is asked. It is said inside the library only. */
export const Staying: Context.Reference<Stay | undefined> = Context.Reference<Stay | undefined>(
  "@ethect/core/Transport/Staying",
  { defaultValue: () => undefined },
);
