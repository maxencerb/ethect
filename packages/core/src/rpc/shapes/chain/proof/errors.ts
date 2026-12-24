import { Data } from "effect";
import { quoted } from "../../../../internal/quoted.ts";
import type * as Hex from "../../../../primitives/Hex.ts";

/**
 * A proof that does not prove what is written beside it, from the state root it was checked
 * against. Nothing in it is to be trusted, and a node of the right block does not send one.
 */
export class ProofInvalid extends Data.TaggedError("ProofInvalid")<{
  /** What does not hold: the account, or one of its slots. */
  readonly part: "account" | "storage";
  /** The slot, as the proof names it. Absent for the account. */
  readonly key?: Hex.Hex;
  readonly message: string;
}> {}

/** What to do when a node says something else than its own proof. */
export const LIE = "Do not trust this answer, and ask another node";

/** The proof of a slot that does not hold, and why. */
export const slotInvalid = (address: string, key: Hex.Hex, why: string): ProofInvalid =>
  new ProofInvalid({
    part: "storage",
    key,
    message: `The proof of the slot ${quoted(key)} of ${address} does not hold: ${why}. ${LIE}`,
  });
