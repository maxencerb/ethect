import { Effect } from "effect";
import { Hash } from "../../src/index.ts";
import { FAILURE, SUCCESS } from "../../src/safe/executions.ts";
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

/**
 * What the page around answers by itself, by method, now or with a promise. What is not here waits for the
 * test.
 */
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
      queueMicrotask(async () => {
        try {
          say({ id: question.id, success: true, data: await scripted(question.params) });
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

/** An execution of the Safe, in a block. */
export interface Executed {
  readonly block: number;
  /** The hash its owners signed. */
  readonly of: Hash.Hash;
  readonly fails?: boolean;
  /** The transaction that ran it. Default: one of its own, {@link ranIn}. */
  readonly run?: Hash.Hash;
  /** Its hash is in the data, as a Safe 1.3.0 writes it. */
  readonly isOld?: boolean;
}

/**
 * The node of the page around, as it knows the executions of a Safe that was new at block 0: its
 * nonce at a block, and its logs. `widest` is how many blocks it reads the logs of at once.
 */
export const history = (
  safe: string,
  latest: number,
  executions: ReadonlyArray<Executed>,
  widest = Infinity,
) => {
  const hex = (value: number) => `0x${value.toString(16)}`;
  const word = (value: number) => value.toString(16).padStart(64, "0");
  return ({ call, params }: { readonly call: string; readonly params: ReadonlyArray<any> }) => {
    if (call === "eth_blockNumber") return hex(latest);
    if (call === "eth_call") {
      return `0x${word(executions.filter(({ block }) => block <= Number(params[1])).length)}`;
    }
    const [from, to] = [Number(params[0].fromBlock), Number(params[0].toBlock)];
    if (call !== "eth_getLogs" || to - from >= widest) throw new Refusal("Request failed");
    return executions.flatMap(({ block, fails, isOld, of, run = ranIn(of) }, index) =>
      block < from || block > to
        ? []
        : [
            {
              address: safe,
              topics: [fails ? FAILURE : SUCCESS, ...(isOld ? [] : [of])],
              data: `0x${isOld ? of.slice(2) : ""}${word(0)}`,
              blockNumber: hex(block),
              blockHash: Hash.keccak256Utf8(`block ${block}`),
              transactionHash: run,
              transactionIndex: hex(index),
              logIndex: hex(index),
              removed: false,
            },
          ],
    );
  };
};

/** The transaction that executed one of the Safe, in {@link history}. */
export const ranIn = (of: Hash.Hash): Hash.Hash => Hash.keccak256Utf8(`the transaction of ${of}`);
