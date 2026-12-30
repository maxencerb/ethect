/** What one read of several ends with, and how it is told to whoever asked for them all. */
import type { Effect, Exit } from "effect";
import type * as Revert from "../../contract/Revert.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Transport from "../../transport/service.ts";

/** The bytes a call returned, the data it reverted with, or why the node gave neither. */
export type Outcome = Exit.Exit<Hex.Hex, Revert.Unknown | Transport.Error>;

/** An outcome for each of several calls, in order: a call that fails fails none of the others. */
export type Outcomes = Effect.Effect<ReadonlyArray<Outcome>, never, Transport.Transport>;
