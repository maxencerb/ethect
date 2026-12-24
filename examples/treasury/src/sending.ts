import { Effect, Option, Schedule, Schema } from "effect";
import { useEffect, useSyncExternalStore } from "react";
import { type Address, Tx } from "@ethect/core";
import { type Failure, inWords } from "./errors.ts";
import { chain, run, type Services } from "./ethect.ts";
import { callsOf, Payment } from "./payments.ts";

/**
 * A list that a wallet of the browser pays, in one signature or in one for each payment. It is kept
 * in this browser from before the first signature until every payment is in a block.
 */
const Sending = Schema.Struct({
  payments: Schema.Array(Payment),
  /** How many are in a block: the first ones of the list. */
  paid: Schema.Number,
  /** What the wallet was asked for: the `count` payments after those that are paid. */
  asked: Schema.optionalKey(
    Schema.Struct({
      count: Schema.Number,
      /** What it answered. Without it, nobody knows whether something was sent. */
      pending: Schema.optionalKey(Tx.pendingSchema),
    }),
  ),
});
export type Sending = typeof Sending.Type;
const Text = Schema.fromJsonString(Schema.toCodecJson(Sending));

const PREFIX = `sending:${chain.id}:`;
const load = (account: Address.Address) =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Text)(localStorage.getItem(PREFIX + account)));

export interface State {
  readonly sending?: Sending | undefined;
  /** What this page does now. `elsewhere`: another tab does it. */
  readonly doing: "nothing" | "checking" | "asking" | "waiting" | "elsewhere";
  readonly problem?: string;
}

// Kept beside React: a click counts at once, and an account that comes back finds what it does.
const states = new Map<Address.Address, State>();
const listeners = new Set<() => void>();
const stateOf = (account: Address.Address): State => {
  const state = states.get(account) ?? { sending: load(account), doing: "nothing" };
  states.set(account, state);
  return state;
};
const show = (account: Address.Address, state: State) => {
  states.set(account, state);
  for (const listener of listeners) listener();
};
const keep = (account: Address.Address, sending: Sending) => {
  localStorage.setItem(PREFIX + account, Schema.encodeSync(Text)(sending));
  return sending;
};

/** One tab at a time sends for an account: two would pay twice. `undefined`: another one does. */
const alone = <A, E, R>(account: Address.Address, effect: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.promise(
      () =>
        new Promise<(() => void) | undefined>((resolve) => {
          void navigator.locks.request(PREFIX + account, { ifAvailable: true }, (lock) => {
            if (lock === null) return resolve(undefined);
            return new Promise<void>((release) => resolve(release));
          });
        }),
    ),
    (release) => (release ? Effect.asSome(effect) : Effect.succeedNone),
    (release) => Effect.sync(() => release?.()),
  );

/** Failures after which the wallet may have sent something: its user has to look. */
const mayBeSent = (error: Failure) =>
  error._tag === "SignerError" &&
  (error.reason === "Unknown" ||
    error.reason === "Disconnected" ||
    error.reason === "AlreadyKnown");

/** Waits until it is in a block, reverted or dropped. Any other failure says that nobody could tell. */
const settle = (pending: Tx.Pending) =>
  Tx.wait(pending).pipe(
    Effect.retry({
      while: (error) =>
        !Tx.isOutcome(error) && !(error._tag === "SignerError" && error.reason === "UnknownBatch"),
      schedule: Schedule.spaced("3 seconds"),
    }),
  );

/** Goes on with a list: waits for what was sent, then, when it may, has the wallet sign the rest. */
const goOn = (account: Address.Address, maySign: boolean) =>
  Effect.gen(function* () {
    // Another tab may have gone further: what is stored is what counts.
    let sending = load(account);
    let batch: "auto" | "never" = "auto";
    while (sending !== undefined && sending.paid < sending.payments.length) {
      const { asked, paid, payments }: Sending = sending;
      const rest = { payments, paid };
      if (asked?.pending) {
        show(account, { sending, doing: "waiting" });
        yield* settle(asked.pending).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (!Tx.isOutcome(error)) return;
              // Until the library tells a transaction that was sped up from one that is gone: what
              // took its place while the page was closed may be the same payment.
              const isUnclear = error._tag === "TxDropped" && error.replacedBy === undefined;
              keep(account, isUnclear ? { ...rest, asked: { count: asked.count } } : rest);
            }),
          ),
        );
        sending = keep(account, { payments, paid: paid + asked.count });
        continue;
      }
      if (asked || !maySign) return;

      show(account, { sending, doing: "checking" });
      const calls = callsOf(payments.slice(paid));
      yield* Tx.simulate(calls, { from: account });
      const [step] = yield* Tx.plan(calls, { from: account, batch });
      const count = step!.calls.length;
      show(account, { sending: keep(account, { ...rest, asked: { count } }), doing: "asking" });
      const pending: Tx.Pending | undefined = yield* Tx.submit(step!).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (!mayBeSent(error)) keep(account, rest);
          }),
        ),
        // The wallet takes no batch after all, or its user declined it: one by one.
        Effect.catchIf(
          (error) => error._tag === "TxUnsupported" && count > 1,
          () => Effect.succeed(undefined),
        ),
      );
      if (pending === undefined) batch = "never";
      sending = keep(account, pending ? { ...rest, asked: { count, pending } } : rest);
    }
  });

const start = (account: Address.Address, maySign: boolean) => {
  const { doing, sending } = stateOf(account);
  if (doing !== "nothing" && doing !== "elsewhere") return;
  show(account, { sending, doing: "checking" });
  run(
    alone(account, goOn(account, maySign)).pipe(
      Effect.map((done): State => ({
        sending: load(account),
        doing: Option.isSome(done) ? "nothing" : "elsewhere",
      })),
      Effect.catch((error) =>
        Effect.sync((): State => ({
          sending: load(account),
          doing: "nothing",
          problem: inWords(error),
        })),
      ),
      Effect.map((state) => show(account, state)),
    ) satisfies Effect.Effect<void, never, Services>,
  );
};

/** Pays a new list. */
export const pay = (account: Address.Address, payments: ReadonlyArray<Payment>) => {
  if (stateOf(account).sending) return;
  show(account, { sending: keep(account, { payments, paid: 0 }), doing: "nothing" });
  start(account, true);
};

/** Has the wallet sign what is left. */
export const resume = (account: Address.Address) => start(account, true);

/** The user looked in their wallet: what it was asked for is there, or it is not. */
export const say = (account: Address.Address, isThere: boolean) => {
  const { sending } = stateOf(account);
  if (!sending?.asked) return;
  const { asked, paid, payments } = sending;
  const next = keep(account, { payments, paid: isThere ? paid + asked.count : paid });
  show(account, { sending: next, doing: "nothing" });
};

/** Forgets a list, and gives the payments that were not made. */
export const forget = (account: Address.Address): ReadonlyArray<Payment> => {
  const { sending } = stateOf(account);
  localStorage.removeItem(PREFIX + account);
  show(account, { doing: "nothing" });
  return sending ? sending.payments.slice(sending.paid) : [];
};

/** What an account sends. What another visit left on its way is waited for, and nothing is signed. */
export function useSending(account: Address.Address): State {
  useEffect(() => {
    start(account, false);
    const onStorage = ({ key }: StorageEvent) => {
      if (key !== PREFIX + account) return;
      const { doing } = stateOf(account);
      if (doing === "nothing" || doing === "elsewhere") {
        show(account, { sending: load(account), doing: "nothing" });
        start(account, false);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [account]);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => stateOf(account),
  );
}
