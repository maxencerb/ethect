import { Effect, Queue, Stream } from "effect";
import { useMemo, useState } from "react";
import type { Address } from "@ethect/core";
import { useRun } from "./ethect.ts";
import { type Run, waitingOf } from "./runs.ts";

const whileSeen = Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const ask = () => {
        if (document.visibilityState === "visible") Queue.offerUnsafe(queue, undefined);
      };
      ask();
      document.addEventListener("visibilitychange", ask);
      return { ask, timer: setInterval(ask, 60_000) };
    }),
    ({ ask, timer }) =>
      Effect.sync(() => {
        clearInterval(timer);
        document.removeEventListener("visibilitychange", ask);
      }),
  ),
);

/**
 * The runs of a Safe, the last one first: what waits for its owners is read when the page opens, when
 * its user comes back to it, and each minute they look at it. A run that was shown stays, so that
 * who looks at it sees it paid.
 */
export function useRuns(safe: Address.Address) {
  const [runs, setRuns] = useState<ReadonlyArray<Run>>();
  const [problem, setProblem] = useState<string>();
  const show = (found: ReadonlyArray<Run>) =>
    setRuns((shown = []) => [
      ...found.filter(({ id }) => !shown.some((run) => run.id === id)),
      ...shown,
    ]);
  useRun(
    useMemo(
      () =>
        Stream.runForEach(whileSeen, () =>
          Effect.match(waitingOf(safe), {
            onSuccess: (found) => {
              show(found);
              setProblem(undefined);
            },
            onFailure: () =>
              setProblem("Safe does not say what is in its queue. Asked again in a minute"),
          }),
        ),
      [safe],
    ),
  );
  return { runs, problem, add: (run: Run) => show([run]) };
}
