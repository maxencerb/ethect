/**
 * The nonce counters of the signers that sign here: one per transport, chain
 * and account. The node is asked for the account's count once
 * (`eth_getTransactionCount`, `"pending"`), then the counter is the truth,
 * until something puts it in doubt.
 */
import { Effect, Semaphore } from "effect";
import { ask } from "../../internal/ask.ts";
import type * as Address from "../../primitives/Address.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { type Error, Transport } from "../../transport/service.ts";

/** Where an account stands on a chain, as its signers know it. */
export interface Counter {
  readonly account: Address.Address;
  /** The lowest nonce never handed out. It never moves back. */
  next: number;
  /** The nonces handed out and given back, lowest first: the next ones handed out. */
  holes: ReadonlyArray<number>;
  /** The highest nonce a node accepted, -1 before any. */
  top: number;
  /**
   * The nonces authorizations took, each after that of its transaction (EIP-7702). Another
   * transaction in the place of that one gives back those it does not take.
   */
  readonly authorized: Set<number>;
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
        next: 0,
        holes: [],
        top: -1,
        authorized: new Set(),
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

const inDoubt = (counter: Counter) => counter.answered < counter.doubts;

/**
 * Reads the node's count when the counter is in doubt. Nothing is handed out
 * below the count: the account used those nonces, here or elsewhere.
 */
const settle = (counter: Counter): Effect.Effect<void, Error, Transport> =>
  Effect.suspend(() => {
    if (!inDoubt(counter)) return Effect.void;
    const { doubts } = counter;
    return Effect.map(count(counter), (count) => {
      counter.next = Math.max(counter.next, count);
      counter.holes = counter.holes.filter((hole) => hole >= count);
      // a doubt raised while the node was being asked is not answered by this count
      counter.answered = doubts;
    });
  });

/** Takes `count` nonces out of those given back. */
const without = (counter: Counter, nonce: number, count: number) =>
  counter.holes.filter((hole) => hole < nonce || hole >= nonce + count);

/**
 * Takes the next nonce: the lowest one given back, or the first never handed out. A
 * transaction that takes several has them in a row, and is given the first.
 */
export const take = (counter: Counter, count = 1): Effect.Effect<number, Error, Transport> =>
  settle(counter).pipe(
    Effect.map(() => {
      const isFree = (nonce: number) => nonce >= counter.next || counter.holes.includes(nonce);
      const nonce =
        counter.holes.find((hole) =>
          Array.from({ length: count }, (_, index) => hole + index).every(isFree),
        ) ?? counter.next;
      counter.holes = without(counter, nonce, count);
      counter.next = Math.max(counter.next, nonce + count);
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

/** Gives nonces back: nothing was sent with them, so the next {@link take} gives them again. */
export const release = (counter: Counter, nonce: number, count = 1): void => {
  const free = Array.from({ length: count }, (_, index) => nonce + index);
  counter.holes = [...new Set([...counter.holes, ...free])].sort((a, b) => a - b);
};

/** A node accepted a transaction that takes `count` nonces: the counter is at least past them. */
export const accepted = (counter: Counter, nonce: number, count = 1): void => {
  counter.top = Math.max(counter.top, nonce + count - 1);
  counter.next = Math.max(counter.next, nonce + count);
  counter.holes = without(counter, nonce, count);
  for (let at = nonce + 1; at < nonce + count; at++) counter.authorized.add(at);
  // it takes the place of one that authorized more: nothing uses the nonces after its own
  for (let at = nonce + count; counter.authorized.delete(at); at++) release(counter, at);
};

/**
 * Whether the account delegates in a transaction that is not mined yet, as far as this counter
 * knows: what `eth_getCode` says of the account is then about to change. The node is asked for
 * the count only when an authorization went out.
 */
export const delegates = (counter: Counter): Effect.Effect<boolean, Error, Transport> =>
  Effect.suspend(() =>
    counter.authorized.size === 0
      ? Effect.succeed(false)
      : Effect.map(ask(getTransactionCount(counter.account, "latest")), (mined) => {
          for (const nonce of counter.authorized) {
            if (nonce < mined) counter.authorized.delete(nonce);
          }
          return counter.authorized.size > 0;
        }),
  );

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
