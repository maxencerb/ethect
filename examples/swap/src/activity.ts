import { Effect, Option } from "effect";
import { useCallback, useEffect, useState } from "react";
import type { Address } from "@ethect/core";
import { inWords } from "./errors.ts";
import { run, type Services } from "./ethect.ts";
import {
  forget,
  isOf,
  isUnknown,
  keep,
  kept,
  type Progress,
  settle,
  type Tell,
} from "./pending.ts";

/** What the page does for the account, or how the last thing it did ended. */
export type Activity =
  | { readonly status: "idle" }
  | Progress
  | { readonly status: "done"; readonly text: string }
  /** `stuck`: it may still be mined, and this wallet cannot say. */
  | { readonly status: "failed"; readonly text: string; readonly stuck: boolean };

const idle: Activity = { status: "idle" };

/** One thing at a time for an account. What another visit, or another tab, left is waited for. */
export function useActivity(account: Address.Address | undefined) {
  const [activity, setActivity] = useState<Activity>(idle);

  const start = useCallback(
    <E extends Parameters<typeof inWords>[0]>(
      action: (tell: Tell) => Effect.Effect<string, E, Services>,
    ) => {
      if (account === undefined) return;
      const tell: Tell = (progress) => {
        // When the next signature is asked for, what came before it is over.
        if (progress.status === "pending") keep(progress);
        else forget(account);
        setActivity(progress);
      };
      run(
        action(tell).pipe(
          Effect.map((text): Activity => ({ status: "done", text })),
          Effect.catch((error) =>
            Effect.succeed<Activity>({
              status: "failed",
              text: inWords(error),
              stuck: isUnknown(error),
            }),
          ),
          Effect.map((ended) => {
            if (ended.status !== "failed" || !ended.stuck) forget(account);
            setActivity(ended);
          }),
        ),
      );
    },
    [account],
  );

  useEffect(() => {
    if (account === undefined) return;
    const resume = () => {
      const left = kept(account);
      if (Option.isNone(left)) return;
      const sent = left.value;
      start((tell) => {
        tell({ status: "pending", ...sent });
        return Effect.as(settle(sent), sent.done);
      });
    };
    resume();
    // Another tab signed something for this account.
    const onStorage = ({ key, newValue }: StorageEvent) => {
      if (newValue !== null && isOf(account, key)) resume();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [account, start]);

  const giveUp = () => {
    if (account !== undefined) forget(account);
    setActivity(idle);
  };
  return {
    activity,
    start,
    giveUp,
    busy: activity.status === "signing" || activity.status === "pending",
  };
}
