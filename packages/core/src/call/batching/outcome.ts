/** What one read of several ends with, and how it is told to whoever asked for them all. */
import type { Exit } from "effect";
import type * as Revert from "../../contract/Revert.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Transport from "../../transport/service.ts";

/** The bytes a call returned, the data it reverted with, or why the node gave neither. */
export type Outcome = Exit.Exit<Hex.Hex, Revert.Unknown | Transport.Error>;
