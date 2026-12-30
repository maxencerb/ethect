import { Effect, Option, Schedule, Schema } from "effect";
import { useEffect, useSyncExternalStore } from "react";
import { Tx } from "@ethect/core";
import type { Opened } from "./device.ts";
import { type Failure, inWords, isAway, isUnpaid } from "./errors.ts";
import { type Payer, run, type Services } from "./ethect.ts";
import { type Intent, prepare, type Review, settle, sign, Signed } from "./operation.ts";

/** What the page does for the account, or how the last thing it did ended. */
export type Activity =
  | { readonly status: "idle" }
  | { readonly status: "preparing" }
  /** The person reads what they would sign. `problem`: why it is not signed yet. */
  | { readonly status: "review"; readonly review: Review; readonly problem?: string }
  | { readonly status: "signing"; readonly review: Review }
  | { readonly status: "pending"; readonly doing: string }
  | { readonly status: "done"; readonly text: string }
  /** `unpaid`: the app does not pay for it. The person can. */
  | { readonly status: "failed"; readonly text: string; readonly unpaid?: Intent }
  /** Something was signed here, and this page cannot read it: nobody knows if it ran. */
  | { readonly status: "unreadable" };

export const isBusy = ({ status }: Activity) =>
  ["preparing", "signing", "pending", "unreadable"].includes(status);

// Kept beside React: a click counts at once, and nothing starts twice.
let activity: Activity = { status: "idle" };
const listeners = new Set<() => void>();
const show = (next: Activity) => {
  activity = next;
  for (const listener of listeners) listener();
};
const start = (effect: Effect.Effect<Activity, Failure, Services>) =>
  run(
    effect.pipe(
      Effect.catch((error) => Effect.succeed<Activity>({ status: "failed", text: inWords(error) })),
      Effect.map(show),
    ),
  );

/** Where an account keeps what it signed, until it is known how that ended. */
const keyOf = ({ owner }: Opened) => `signed:${owner.address}`;
const Text = Schema.fromJsonString(Schema.toCodecJson(Signed));

/** Whether nothing of it is on its way any more. */
const isOver = (error: Failure) => Tx.isOutcome(error) || error._tag === "UserOperationRefused";

/** Sends what is kept, or sends it again, and says how it ends. */
const follow = (device: Opened) => {
  if (activity.status === "pending") return;
  const key = keyOf(device);
  const text = localStorage.getItem(key);
  if (text === null) {
    if (activity.status === "unreadable") show({ status: "idle" }); // another tab let it go
    return;
  }
  const signed = Option.getOrUndefined(Schema.decodeUnknownOption(Text)(text));
  if (signed === undefined) return show({ status: "unreadable" });
  const { doing, done } = signed;
  const forget = Effect.sync(() => {
    if (localStorage.getItem(key) === text) localStorage.removeItem(key);
  });
  show({ status: "pending", doing });
  start(
    settle(device, signed).pipe(
      // What was signed may be on its way: it is asked for until somebody says how it ended.
      Effect.retry({ while: isAway, schedule: Schedule.spaced("3 seconds") }),
      Effect.tap(forget),
      Effect.tapError((error) => (isOver(error) ? forget : Effect.void)),
      Effect.as<Activity>({ status: "done", text: done }),
    ),
  );
};

/** Works out what an intent takes, for the person to agree to. */
export const review = (device: Opened, intent: Intent, payer: Payer) => {
  if (isBusy(activity)) return;
  show({ status: "preparing" });
  start(
    prepare(device, intent, payer).pipe(
      Effect.map((review): Activity => ({ status: "review", review })),
      Effect.catch((error) =>
        payer === "app" && isUnpaid(error)
          ? Effect.succeed<Activity>({ status: "failed", text: inWords(error), unpaid: intent })
          : Effect.fail(error),
      ),
    ),
  );
};

/** They agreed: their passkey signs, and what it signed is kept before it leaves. */
export const confirm = (device: Opened, review: Review) => {
  if (isBusy(activity)) return;
  show({ status: "signing", review });
  run(
    Effect.match(sign(device, review), {
      onFailure: (error) => show({ status: "review", review, problem: inWords(error) }),
      onSuccess: (signed) => {
        localStorage.setItem(keyOf(device), Schema.encodeSync(Text)(signed));
        follow(device);
      },
    }),
  );
};

export const close = () => {
  if (!isBusy(activity)) show({ status: "idle" });
};

/** Lets go of what cannot be read, once the person looked at their balance. */
export const letGo = (device: Opened) => {
  localStorage.removeItem(keyOf(device));
  show({ status: "idle" });
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useActivity(device: Opened) {
  useEffect(() => {
    follow(device); // what the last visit left
    const onStorage = ({ key }: StorageEvent) => {
      if (key === keyOf(device)) follow(device); // what another tab sends
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [device]);
  return useSyncExternalStore(subscribe, () => activity);
}
