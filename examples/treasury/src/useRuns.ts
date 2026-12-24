import { Effect, Queue, Stream } from "effect";
import { useMemo, useState } from "react";
import type { Address } from "@ethect/core";
import { useRun } from "./ethect.ts";
import { type Run, runsOf } from "./runs.ts";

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
 * The runs of a Safe, the last one first: read when the page opens, when its user comes back to it,
 * and each minute they look at it. A visitor may ask the service 5,000 times in some days, so what
 * changes often, who signed, is asked of Safe{Wallet} instead.
 */
export function useRuns(safe: Address.Address) {
  const [listed, setListed] = useState<ReadonlyArray<Run>>();
  const [problem, setProblem] = useState<string>();
  // Those of this visit, until the service has them.
  const [mine, setMine] = useState<ReadonlyArray<Run>>([]);
  const [asked, setAsked] = useState(0);
  useRun(
    useMemo(
      () =>
        Stream.runForEach(whileSeen, () =>
          runsOf(safe).pipe(
            Effect.map((runs) => {
              setListed(runs);
              setProblem(undefined);
            }),
            Effect.catch(() =>
              Effect.sync(() =>
                setProblem("Safe does not say what is in its queue. Asked again in a minute"),
              ),
            ),
          ),
        ),
      // oxlint-disable-next-line react/exhaustive-deps
      [safe, asked],
    ),
  );
  const isListed = (run: Run) => listed?.some(({ pending }) => pending.id === run.pending.id);
  const missing = mine.filter((run) => !isListed(run));
  return {
    runs: listed || missing.length > 0 ? [...missing, ...(listed ?? [])] : undefined,
    problem,
    /** Asks now. */
    refresh: () => setAsked((times) => times + 1),
    add: (run: Run) => setMine((runs) => [run, ...runs]),
  };
}
