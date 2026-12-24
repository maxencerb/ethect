import { Data } from "effect";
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
