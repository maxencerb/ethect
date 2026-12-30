import { Effect } from "effect";
import { useEffect, useSyncExternalStore } from "react";
import type { Address } from "@ethect/core";
import { type Failure, inWords } from "./errors.ts";
import { run, type Services } from "./ethect.ts";
import {
  type Attempt,
  attemptsOf,
  forget,
  isAttempt,
  keep,
  type Progress,
  settle,
  type Tell,
} from "./pending.ts";

/** What the page does for an account, or how the last thing it did ended. */
export type Activity =
  | { readonly status: "idle" }
  | Progress
  | { readonly status: "done" | "failed"; readonly text: string }
  /** It may have been sent, and nobody can tell but the user. */
  | { readonly status: "open"; readonly text: string; readonly attempt: Attempt };

const idle: Activity = { status: "idle" };
const isItSent = (attempt: Attempt): Activity => ({
  status: "open",
  text: `${attempt.doing}. Your wallet may have sent this. Look at its activity.`,
  attempt,
});

// Kept beside React: a click counts at once, and an account that comes back finds what it does.
const activities = new Map<Address.Address, Activity>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const activityOf = (account: Address.Address | undefined) =>
  (account && activities.get(account)) ?? idle;
const show = (account: Address.Address, activity: Activity) => {
  activities.set(account, activity);
  for (const listener of listeners) listener();
};

export const isBusy = ({ status }: Activity) => !["idle", "done", "failed"].includes(status);

/** Does one thing for an account, unless it does another. Gives what to say when it is done. */
export const start = (
  account: Address.Address,
  action: (tell: Tell) => Effect.Effect<string, Failure, Services>,
  followed?: Attempt,
) => {
  if (isBusy(activityOf(account))) return;
  show(account, { status: "checking" });
  let attempt = followed;
  const tell: Tell = (progress) =>
    Effect.gen(function* () {
      if (progress.status === "pending") {
        if (attempt) {
          attempt = { ...attempt, pending: progress.pending };
          // It is sent: this page goes on when there is no room for its hash.
          yield* Effect.ignore(keep(attempt));
        }
      } else {
        // Something else is asked for: what came before it is over.
        if (attempt) forget(attempt);
        attempt = undefined;
        if (progress.status === "sending") {
          const { doing, done } = progress;
          const next = { id: crypto.randomUUID(), account, doing, done };
          yield* keep(next);
          attempt = next;
        }
      }
      show(account, progress);
    });
  run(
    Effect.match(action(tell), {
      onSuccess: (text): Activity => ({ status: "done", text }),
      onFailure: (error): Activity => {
        const text = inWords(error);
        // Lost: it may have been sent, and nobody can tell. After any other failure it is over.
        if (!attempt || error._tag !== "TxLost") return { status: "failed", text };
        return attempt.pending ? { status: "open", text, attempt } : isItSent(attempt);
      },
    }).pipe(
      Effect.map((ended) => {
        if (attempt && ended.status !== "open") forget(attempt);
        show(account, ended);
      }),
    ),
  );
};

/** Goes on with what another visit left, or what another tab sent. */
const resume = (account: Address.Address, isVisit: boolean) => {
  const { status } = activityOf(account);
  if (status === "open") show(account, idle);
  if (isBusy(activityOf(account))) return;
  const left = attemptsOf(account);
  const sent = left.find(({ pending }) => pending !== undefined);
  if (sent?.pending !== undefined) {
    const { doing, done, pending } = sent;
    const follow = (tell: Tell) =>
      tell({ status: "pending", doing, pending }).pipe(
        Effect.andThen(settle(pending)),
        Effect.as(done),
      );
    return start(account, follow, sent);
  }
  // What another tab asks now is shown there. What is found by a visit was left without an answer.
  const [attempt] = left;
  if (attempt && (isVisit || status === "open")) show(account, isItSent(attempt));
};

/** The user looked in their wallet: it is there, or it is not. */
export const close = (attempt: Attempt, isThere: boolean) => {
  forget(attempt);
  show(
    attempt.account,
    isThere ? { status: "done", text: "It counts once it is in a block" } : idle,
  );
  resume(attempt.account, true);
};

export function useActivity(account: Address.Address | undefined) {
  useEffect(() => {
    if (account === undefined) return;
    resume(account, true);
    const onStorage = ({ key }: StorageEvent) => {
      if (isAttempt(key)) resume(account, false);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [account]);
  return useSyncExternalStore(subscribe, () => activityOf(account));
}
