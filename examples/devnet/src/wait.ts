import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schedule } from "effect";

/** Reads until the answer is as wanted. The timeout of the test says when to give up. */
export const eventually =
  <A>(wanted: (value: A) => boolean) =>
  <E, R>(read: Effect.Effect<A, E, R>) =>
    Effect.repeat(read, { until: wanted, schedule: Schedule.spaced("20 millis") });

/** A folder that is removed with the test. */
export const temporaryFolder = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "example-"))),
  (folder) => Effect.sync(() => rmSync(folder, { recursive: true })),
);
