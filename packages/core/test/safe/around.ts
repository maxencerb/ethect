import { Effect } from "effect";
import type { Frame, Received } from "../../src/safe/app/frame.ts";

/** Where Safe{Wallet} is, for a page that is told of no other. */
export const SITE = "https://app.safe.global";

/** A question the page around was sent. */
export interface Question {
  readonly id: string;
  readonly method: string;
  readonly params: unknown;
  readonly env: { readonly sdkVersion: string };
}

/** The page around the app, which says nothing but what the test has it say. */
export interface Around extends Frame {
  /** What it was sent, with the origin it was sent to. */
  readonly sent: ReadonlyArray<Question & { readonly to: string }>;
  /** The methods it was asked, without the handshake. */
  readonly asked: () => ReadonlyArray<string>;
  /** Says anything to the app. */
  readonly say: (data: unknown, origin?: string) => void;
  /** Answers the last question of a method. */
  readonly answer: (method: string, data: unknown, origin?: string) => void;
  /** Refuses the last question of a method. */
  readonly refuse: (method: string, error?: unknown) => void;
  readonly listeners: () => number;
}

/** What the page around answers by itself, by method. What is not here waits for the test. */
export type Script = Readonly<Record<string, (params: any) => unknown>>;

/** Thrown by an answer of a script: the page refuses, and says this. */
export class Refusal {
  readonly error: unknown;
  constructor(error: unknown) {
    this.error = error;
  }
}

/** A page around the app. `parent` is the origin the browser says it has. */
export const around = (parent?: string, script: Script = {}): Around => {
  const sent: Array<Question & { readonly to: string }> = [];
  const listeners = new Set<(message: Received) => void>();
  const say = (data: unknown, origin = SITE) =>
    listeners.forEach((listener) => listener({ origin, data }));
  const last = (method: string) => sent.findLast((question) => question.method === method)?.id;
  return {
    parent,
    sent,
    asked: () => sent.map(({ method }) => method).filter((method) => method !== "getSafeInfo"),
    say,
    answer: (method, data, origin) => say({ id: last(method), success: true, data }, origin),
    refuse: (method, error) => say({ id: last(method), success: false, error }),
    listeners: () => listeners.size,
    post: (message, to) => {
      // as a browser does: a copy, and what cannot be copied throws
      const question = structuredClone(message) as Question;
      sent.push({ ...question, to });
      const scripted = script[question.method];
      if (scripted === undefined) return;
      queueMicrotask(() => {
        try {
          say({ id: question.id, success: true, data: scripted(question.params) });
        } catch (thrown) {
          if (!(thrown instanceof Refusal)) throw thrown;
          say({ id: question.id, success: false, error: thrown.error });
        }
      });
    },
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

/** Lets what was said be heard, and what follows from it be done. */
export const turn = Effect.promise(
  () => new Promise<void>((resolve) => setImmediate(resolve)),
).pipe(Effect.repeat({ times: 5 }));
