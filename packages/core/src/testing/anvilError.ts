/** The failure of an anvil that a test started. A file of its own: what gives it needs it too. */
import { Data } from "effect";

/**
 * Anvil could not be started, or was given code that is not Safe's. `output` is what it printed
 * before giving up.
 */
export class AnvilError extends Data.TaggedError("AnvilError")<{
  readonly message: string;
  readonly output: string;
  readonly cause?: unknown;
}> {}
