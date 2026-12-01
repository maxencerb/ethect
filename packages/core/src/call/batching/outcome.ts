/** What one read of several ends with, and how it is told to whoever asked for them all. */
import { Effect, type Exit, Result } from "effect";
import type * as Revert from "../../contract/Revert.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Transport from "../../transport/service.ts";

/** The bytes a call returned, the data it reverted with, or why the node gave neither. */
export type Outcome = Exit.Exit<Hex.Hex, Revert.Unknown | Transport.Error>;

/**
 * A read as one of several: a revert is the outcome of that call alone, and
 * any other failure is everyone's.
 */
export const settled = <R>(
  read: Effect.Effect<Hex.Hex, Revert.Unknown | Transport.Error, R>,
): Effect.Effect<Result.Result<Hex.Hex, Revert.Unknown>, Transport.Error, R> =>
  read.pipe(
    Effect.map(Result.succeed),
    Effect.catchTag("UnknownRevert", (revert) => Effect.succeed(Result.fail(revert))),
  );
