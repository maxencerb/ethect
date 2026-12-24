/**
 * The nonce counters of the signers that sign here: one per transport, chain
 * and account. The node is asked for the account's count once
 * (`eth_getTransactionCount`, `"pending"`), then the counter is the truth,
 * until something puts it in doubt. What the node forgets is found by `look.ts`.
 */
import { Effect, Semaphore } from "effect";
import type { RpcError } from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { type Error, Transport } from "../../transport/service.ts";

/** A transaction that was accepted, kept to be sent again if the node forgets it. */
export interface Kept {
  readonly hash: Hash.Hash;
  /** Its signed bytes. None when it did not go to the node: they are not the node's to have. */
  readonly raw: Hex.Hex | undefined;
  /** Its place among those that were accepted. */
  readonly order: number;
}

/** A transaction the node has not got, and refuses. */
export interface Refused {
  readonly hash: Hash.Hash;
  readonly refused: RpcError;
}

/** Where an account stands on a chain, as its signers know it. */
export interface Counter {
  readonly account: Address.Address;
  readonly chainId: number;
  /** The lowest nonce never handed out. It never moves back. */
  next: number;
  /** The nonces handed out and given back, lowest first: the next ones handed out. */
  holes: ReadonlyArray<number>;
  /** The highest nonce a node accepted, -1 before any. */
  top: number;
  /**
   * The last transaction accepted at each nonce: after a replacement or a cancellation, never
   * what it replaced.
   */
  readonly sent: Map<number, Kept>;
  /** How many were accepted, replacements included. */
  order: number;
  /** The nonces on their way to the node: handed out, or set, and not answered yet. */
  readonly taken: Set<number>;
  /** The highest count the node gave. */
  count: number;
  /** When it was last looked at for a hole, in milliseconds, and the look that is running. */
  looked: number;
  looking: Effect.Effect<unknown, Error> | undefined;
  /** The hole the last look found, and the last one a warning was logged for. */
  missing: number | undefined;
  warned: number | undefined;
  /** The transaction that was sent at that hole, and why the node refuses it now. */
  refused: Refused | undefined;
  /** How many times the counter was put in doubt. It starts in doubt: the node was never asked. */
  doubts: number;
  /** How many of those doubts the node's count has answered. */
  answered: number;
  /** Held while the count is read and a nonce taken: one asks, the others wait for the answer. */
  readonly lock: Semaphore.Semaphore;
}

/** The counters of each transport, by chain and account. Gone with the transport. */
const counters = new WeakMap<Transport["Service"], Map<string, Counter>>();

/** The counter of an account on a chain, for the transport in context. */
export const of = (
  account: Address.Address,
  chainId: number,
): Effect.Effect<Counter, never, Transport> =>
  Transport.use((transport) =>
    Effect.sync(() => {
      const ofTransport = counters.get(transport) ?? new Map<string, Counter>();
      counters.set(transport, ofTransport);
      const key = `${chainId}:${account}`;
      const counter: Counter = ofTransport.get(key) ?? {
        account,
        chainId,
        next: 0,
        holes: [],
        top: -1,
        sent: new Map(),
        order: 0,
        taken: new Set(),
        count: 0,
        looked: Number.NEGATIVE_INFINITY,
        looking: undefined,
        missing: undefined,
        warned: undefined,
        refused: undefined,
        doubts: 1,
        answered: 0,
        lock: Semaphore.makeUnsafe(1),
      };
      ofTransport.set(key, counter);
      return counter;
    }),
  );

/** The node's count of the account with what is pending: the nonce it expects next. */
const count = (counter: Counter) => ask(getTransactionCount(counter.account, "pending"));

/** Whether the node is to be asked before the next nonce is taken. */
export const inDoubt = (counter: Counter) => counter.answered < counter.doubts;

/** How many nonces below the node's count keep their transaction: a reorg may take that many back. */
const KEPT = 64;

/**
 * Reads the node's count. Nothing is handed out below it: the account used those nonces, here
 * or elsewhere.
 */
export const read = (counter: Counter): Effect.Effect<number, Error, Transport> =>
  Effect.suspend(() => {
    const { doubts } = counter;
    return Effect.map(count(counter), (count) => {
      counter.next = Math.max(counter.next, count);
      counter.holes = counter.holes.filter((hole) => hole >= count);
      counter.count = Math.max(counter.count, count);
      for (const nonce of counter.sent.keys()) {
        if (nonce < counter.count - KEPT) counter.sent.delete(nonce);
      }
      // a doubt raised while the node was being asked is not answered by this count
      counter.answered = Math.max(counter.answered, doubts);
      return count;
    });
  });

/** Reads the node's count when the counter is in doubt. */
const settle = (counter: Counter): Effect.Effect<void, Error, Transport> =>
  Effect.suspend(() => (inDoubt(counter) ? Effect.asVoid(read(counter)) : Effect.void));

/** Takes the next nonce: the lowest one given back, or the first never handed out. */
export const take = (counter: Counter): Effect.Effect<number, Error, Transport> =>
  settle(counter).pipe(
    Effect.map(() => {
      const [hole, ...rest] = counter.holes;
      counter.holes = hole === undefined ? counter.holes : rest;
      const nonce = hole ?? counter.next++;
      counter.taken.add(nonce);
      return nonce;
    }),
    Semaphore.withPermit(counter.lock),
  );

/**
 * The nonce {@link take} would give, without taking it. A counter in doubt
 * asks the node and keeps nothing of the answer: looking changes nothing.
 */
export const peek = (counter: Counter): Effect.Effect<number, Error, Transport> =>
  Effect.suspend(() => (inDoubt(counter) ? count(counter) : Effect.succeed(0))).pipe(
    Effect.map(
      (count) => counter.holes.find((hole) => hole >= count) ?? Math.max(counter.next, count),
    ),
  );

/** Gives a nonce back: nothing was sent with it, so the next {@link take} gives it again. */
export const release = (counter: Counter, nonce: number): void => {
  counter.holes = [...new Set([...counter.holes, nonce])].sort((a, b) => a - b);
};

/** A node accepted a transaction at `nonce`: the counter is at least past it. */
export const accepted = (counter: Counter, nonce: number): void => {
  counter.top = Math.max(counter.top, nonce);
  counter.next = Math.max(counter.next, nonce + 1);
  counter.holes = counter.holes.filter((hole) => hole !== nonce);
};

/** Keeps what was accepted at a nonce, in place of what was there. */
export const keep = (counter: Counter, nonce: number, sent: Omit<Kept, "order">): void => {
  counter.sent.set(nonce, { ...sent, order: ++counter.order });
};

/** Whether a nonce is still to be used: never handed out, or given back. */
export const isFree = (counter: Counter, nonce: number): boolean =>
  nonce >= counter.next || counter.holes.includes(nonce);

/**
 * Forgets what was sent. The next nonce is the node's count, even below what was handed out.
 */
export const reset = (counter: Counter): void => {
  counter.next = 0;
  counter.holes = [];
  counter.top = -1;
  counter.count = 0;
  counter.sent.clear();
  counter.missing = undefined;
  counter.warned = undefined;
  counter.refused = undefined;
  doubt(counter);
};

/** The counter may be wrong: the node's count is read again before the next nonce is taken. */
export const doubt = (counter: Counter): void => {
  counter.doubts++;
};

/**
 * The nonces given back that an accepted transaction waits behind: a node
 * mines nothing above a nonce that was never sent.
 */
export const gaps = (counter: Counter): Effect.Effect<ReadonlyArray<number>, Error, Transport> =>
  settle(counter).pipe(
    Effect.map(() => counter.holes.filter((hole) => hole < counter.top)),
    Semaphore.withPermit(counter.lock),
  );

/** Takes one nonce among those given back. `false` when a send took it first. */
export const claim = (counter: Counter, nonce: number): boolean => {
  const free = counter.holes.includes(nonce);
  counter.holes = counter.holes.filter((hole) => hole !== nonce);
  return free;
};
