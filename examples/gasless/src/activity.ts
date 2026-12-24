import { Effect, Option, Schedule, Schema } from "effect";
import { useEffect, useSyncExternalStore } from "react";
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
  | { readonly status: "failed"; readonly text: string; readonly unpaid?: Intent };

export const isBusy = ({ status }: Activity) =>
  ["preparing", "signing", "pending"].includes(status);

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

/** What was signed, kept until the chain says how it ended: a reload goes on from there. */
const KEY = "signed";
const Text = Schema.fromJsonString(Schema.toCodecJson(Signed));

/** Sends what is kept, or sends it again, and says how it ends. */
const follow = (device: Opened) => {
  const text = localStorage.getItem(KEY);
  const signed = Option.getOrUndefined(Schema.decodeUnknownOption(Text)(text));
  // What another account signed on this device waits for it.
  if (signed?.operation.sender !== device.owner.address || activity.status === "pending") return;
  const { doing, done } = signed;
  show({ status: "pending", doing });
  start(
    settle(device, signed).pipe(
      // What was signed may be on its way: it is asked for until somebody says how it ended.
      Effect.retry({ while: isAway, schedule: Schedule.spaced("3 seconds") }),
      Effect.as<Activity>({ status: "done", text: done }),
      Effect.ensuring(
        Effect.sync(() => {
          if (localStorage.getItem(KEY) === text) localStorage.removeItem(KEY);
        }),
      ),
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
        localStorage.setItem(KEY, Schema.encodeSync(Text)(signed));
        follow(device);
      },
    }),
  );
};

export const close = () => {
  if (!isBusy(activity)) show({ status: "idle" });
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useActivity(device: Opened) {
  useEffect(() => {
    follow(device); // what the last visit left
    const onStorage = ({ key }: StorageEvent) => {
      if (key === KEY) follow(device); // what another tab sends
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [device]);
  return useSyncExternalStore(subscribe, () => activity);
}
