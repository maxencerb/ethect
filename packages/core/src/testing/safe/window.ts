/**
 * Safe{Wallet} in the browser of one person: the frame that holds the app, and the one window that
 * asks its user. What the page says as a window opens and closes is at the head of `page.ts`.
 */
import { Effect, Latch } from "effect";
import type { Frame, Received } from "../../safe/app/frame.ts";

/** The site of Safe{Wallet}: the one `SafeApp.layer` trusts when it is told of no other. */
const ORIGIN = "https://app.safe.global";
/** The version of the protocol the page speaks. */
const VERSION = "9.1.0";
/** What the page says when its user closes a prompt. */
const REJECTED = "Transaction was rejected";

/** What the page in the frame asks. */
interface Request {
  readonly id: string;
  readonly method: string;
  readonly params: any;
}

/** What the page shows its user, for one request. */
interface Window {
  readonly id: string;
  /** Whether the page says that it was closed. */
  readonly answers: boolean;
  /** Whether it has "Add to batch": it shows transactions. */
  readonly batches: boolean;
  /** Has the user sign. It is done when the app can be told. */
  readonly sign: Effect.Effect<object, unknown>;
}

/** The page of one person, with no window open. */
export const browserOf = ({
  answering,
  answers,
  prompts,
  readOnly,
  signsOnChain,
}: {
  /** What the page answers by itself. */
  readonly answers: { readonly [method: string]: (params: any) => Effect.Effect<unknown, unknown> };
  /** What opens a window, and what signs it. */
  readonly prompts: { readonly [method: string]: (params: any) => Effect.Effect<object, unknown> };
  readonly readOnly: boolean;
  readonly signsOnChain: boolean;
  /** Runs what a message asked for, for as long as the page is open. */
  readonly answering: (effect: Effect.Effect<void>) => unknown;
}) => {
  // --- the frame ------------------------------------------------------------------------

  const listeners = new Set<(message: Received) => void>();
  const say = (message: object) =>
    // whoever listens now: the page in the frame may have been closed since it asked
    listeners.forEach((listener) => listener({ origin: ORIGIN, data: structuredClone(message) }));

  const answer = (id: string, data: unknown) => say({ id, success: true, version: VERSION, data });
  const refuse = (id: string, error: string) =>
    say({ id, success: false, version: VERSION, error });

  // --- the window -------------------------------------------------------------------------

  /** The one window of the page, while it is open. */
  let window: Window | undefined;
  const isOpen = Latch.makeUnsafe();
  const turnTo = (next: Window | undefined) => {
    window = next;
    if (next === undefined) isOpen.closeUnsafe();
    else isOpen.openUnsafe();
  };
  /** The request the page answers for: the last one, until its window is closed. */
  let current: string | undefined;
  /** What the user does with the next prompt, and with the next question whether to discard one. */
  let then: "sign" | "refuse" | "leave" | "batch" = "sign";
  let keeps = false;

  const close = () => {
    if (window?.answers && current !== undefined) {
      refuse(current, REJECTED);
      current = undefined;
    }
    turnTo(undefined);
  };

  /** The user signs in the window that is open. */
  const signIn = (own: Window) =>
    Effect.matchEffect(own.sign, {
      onSuccess: (data) =>
        Effect.sync(() => {
          // closed while the other owners signed: the app was told so
          if (window !== own) return;
          turnTo(undefined);
          if (current === own.id) answer(own.id, data);
        }),
      onFailure: () =>
        Effect.sync(() => {
          if (window === own) turnTo(undefined);
          refuse(own.id, "Request failed");
        }),
    });

  /** Opens a window, and has the user do what the test said. */
  const show = (own: Window) =>
    Effect.suspend(() => {
      current = own.id;
      if (window !== undefined) {
        const kept = keeps;
        keeps = false;
        if (kept) return Effect.void;
        close();
      }
      turnTo(own);
      // the window of a message has no "Add to batch": that is for the transaction after it
      const later = then === "batch" && !own.batches;
      const does = readOnly ? "refuse" : later ? "sign" : then;
      if (!later) then = "sign";
      if (does === "refuse") close();
      if (does === "batch") turnTo(undefined);
      return does === "sign" ? signIn(own) : Effect.void;
    });

  const receive = ({ id, method, params }: Request) =>
    Effect.suspend(() => {
      const sign = prompts[method]?.(params);
      if (sign !== undefined) {
        const batches = method === "sendTransactions";
        return show({ id, answers: batches || !signsOnChain, batches, sign });
      }
      return Effect.match(answers[method]?.(params) ?? Effect.succeed(undefined), {
        onSuccess: (data) => {
          if (data !== undefined) answer(id, data);
        },
        onFailure: () => refuse(id, "Request failed"),
      });
    });

  /** The page of another Safe, when the user went there with the app open. */
  let elsewhere: Frame | undefined;
  let leave = () => {};
  const goTo = (other: Frame) =>
    Effect.sync(() => {
      leave();
      elsewhere = other === frame ? undefined : other;
      const stop = elsewhere?.listen((message) =>
        listeners.forEach((listener) => listener(message)),
      );
      leave = () => stop?.();
    });

  const frame: Frame = {
    parent: ORIGIN,
    post: (message, origin) => {
      if (elsewhere !== undefined) return elsewhere.post(message, origin);
      const copy = structuredClone(message) as Request;
      if (origin === ORIGIN) answering(Effect.andThen(Effect.yieldNow, receive(copy)));
    },
    listen: (listener) => {
      // the app is opened again, and no window is left of the time before
      turnTo(undefined);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  /** What a test does with the page. */
  const hands = {
    refuseNext: Effect.sync(() => {
      then = "refuse";
    }),
    leaveNext: Effect.sync(() => {
      then = "leave";
    }),
    batchNext: Effect.sync(() => {
      then = "batch";
    }),
    sign: Effect.andThen(
      isOpen.await,
      Effect.suspend(() => (window === undefined ? Effect.void : signIn(window))),
    ),
    close: Effect.andThen(isOpen.await, Effect.sync(close)),
  };

  return {
    frame,
    hands,
    goTo,
    /** Asked whether to discard what is in the window, the user says no, once. */
    keepNext: Effect.sync(() => {
      keeps = true;
    }),
  };
};
