/**
 * The nonce counters of the signers that sign here: one per transport, chain and account.
 *
 * ```text
 * the next nonce       above all of these:
 *   the count          eth_getTransactionCount(account, "pending"): read once, then when something
 *                      puts the counter in doubt, and at each look of look.ts
 *   what is kept       the last transaction a node accepted at each nonce, until it is over
 *   what is on its way
 *   the floor          a wait saw a transaction mined below it, or the node said so
 *
 * it may go back       to a nonce nothing of ours is at. What was sent there is over, or was
 *                      another program's, and only one of the two can be mined
 *
 * what is kept at a nonce, once a wait or the node says what became of it
 *   it is mined        it stays, 64 nonces deep below what is mined: a reorg takes blocks back
 *   another one is     it is forgotten
 *   it reverted        the same: the program was told that it is over, and may have signed again
 *   it is lost         the same, and its nonce is given back: the next one sent takes it
 *   replaced here      before the new one leaves. It comes back when the node refuses that one
 * ```
 */
import { Clock, Effect, Exit, Option, Predicate, Semaphore } from "effect";
import type { RpcError } from "../../errors/RpcError.ts";
import type { TransportError } from "../../errors/TransportError.ts";
import { ask } from "../../internal/ask.ts";
import type { Over, Word } from "../../internal/lookout.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { type Error, Transport } from "../../transport/service.ts";
import * as Refusals from "../refusals.ts";

/**
 * What was accepted at a nonce. Its signed bytes, to be sent again if the node forgets it, unless it
 * did not go to the node: they are not the node's to have. Nor has it a hash when a program sent
 * it itself, at a nonce it had from `Nonces.use`.
 */
export type Kept = {
  /** What it does, as one hash: `internal/content.ts`. */
  readonly content?: Hash.Hash;
} & (
  | {
      readonly hash: Hash.Hash;
      readonly raw: Hex.Hex;
      /** When the node last accepted it, in milliseconds. */
      at: number;
    }
  | {
      readonly hash: Hash.Hash | undefined;
      readonly raw: undefined;
      /** Whether a `Tx.Broadcast` of the program said that it took it. */
      readonly isTaken: boolean;
    }
);

/** A nonce the node has nothing at, below one of ours, or below one that is known to be mined. */
export interface Gap {
  readonly nonce: number;
  /** What was accepted at it, and why the node refuses it now. */
  readonly refused?: { readonly hash: Hash.Hash; readonly error: RpcError };
}

/** Where an account stands on a chain, as its signers know it. */
export interface Counter {
  readonly account: Address.Address;
  readonly chainId: number;
  /** The lowest nonce never handed out. */
  next: number;
  /** The nonces handed out and given back, lowest first: the next ones handed out. */
  holes: ReadonlyArray<number>;
  /** The last transaction accepted at each nonce, until it is over. */
  readonly sent: Map<number, Kept>;
  /** The nonces on their way to the node, with what was kept at each before. */
  readonly taken: Map<number, Kept | undefined>;
  /** One permit for each nonce something was sent at in place of another: see {@link instead}. */
  readonly gates: Map<number, Semaphore.Semaphore>;
  /** The first nonce above all that is known to be mined, unless the chain went back. */
  floor: number;
  /** How many times the counter was put in doubt. It starts in doubt: the node was never asked. */
  doubts: number;
  /** How many of those doubts the node's count has answered. */
  answered: number;
  /** What the node counted last with what is pending, and when, in milliseconds. */
  counted: { readonly next: number; readonly at: number };
  /** Held while the count is read for a nonce: one asks, the others wait for the answer. */
  readonly lock: Semaphore.Semaphore;
  /** When the last look began, in milliseconds, and the one that is running: `look.ts`. */
  looked: number;
  looking: Effect.Effect<ReadonlyArray<unknown>, Error> | undefined;
  /** The first gap of the last look, and when a warning said so. */
  missing: (Gap & { warned: number }) | undefined;
}

/** No count was read yet. */
const never = { next: 0, at: Number.NEGATIVE_INFINITY };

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
        sent: new Map(),
        taken: new Map(),
        gates: new Map(),
        floor: 0,
        doubts: 1,
        answered: 0,
        counted: never,
        lock: Semaphore.makeUnsafe(1),
        looked: Number.NEGATIVE_INFINITY,
        looking: undefined,
        missing: undefined,
      };
      ofTransport.set(key, counter);
      return counter;
    }),
  );

/** The node's count of the account with what is pending: the nonce it expects next. */
const count = (counter: Counter) => ask(getTransactionCount(counter.account, "pending"));

/** Whether the node is to be asked before the next nonce is taken. */
export const inDoubt = (counter: Counter) => counter.answered < counter.doubts;

/** The counter may be wrong: the node's count is read again before the next nonce is taken. */
export const doubt = (counter: Counter): void => {
  counter.doubts++;
};

/** The first nonce above what was accepted, and is not over. */
const top = ({ sent }: Counter): number => {
  let top = 0;
  for (const nonce of sent.keys()) top = Math.max(top, nonce + 1);
  return top;
};

/** The next nonce of an account the node counts `count` transactions of. */
const after = (counter: Counter, count: number): number => {
  let next = Math.max(count, counter.floor, top(counter));
  for (const nonce of counter.taken.keys()) next = Math.max(next, nonce + 1);
  return next;
};

/** Whether the node was given something that is kept. What a relay was given is not the node's. */
export const isShown = ({ sent }: Counter): boolean =>
  [...sent.values()].some(({ raw }) => raw !== undefined);

/** How many nonces below what is mined keep their transaction: a reorg may take that many back. */
const KEPT = 64;

/**
 * How many transactions the node counts as mined, when more are kept than a reorg may take back. A
 * program that waits for none of them never says.
 */
const past = (counter: Counter) =>
  counter.sent.size > KEPT
    ? ask(getTransactionCount(counter.account, "latest"))
    : Effect.succeed(0);

/** Reads the node's count, and what the next nonce is by it. */
export const read = (counter: Counter): Effect.Effect<number, Error, Transport> =>
  Effect.suspend(() => {
    const { doubts } = counter;
    const asked = Effect.all([count(counter), past(counter), Clock.currentTimeMillis], {
      concurrency: "unbounded",
    });
    return Effect.map(asked, ([count, past, at]) => {
      if (counter.doubts === doubts) counter.counted = { next: count, at };
      // not when it was put in doubt since: `reset` says that the chain was taken back
      if (counter.doubts === doubts) mined(counter, past - 1);
      for (const nonce of counter.sent.keys()) {
        if (nonce < counter.floor - KEPT) counter.sent.delete(nonce);
      }
      for (const nonce of counter.gates.keys()) {
        if (nonce < count) counter.gates.delete(nonce);
      }
      counter.next = after(counter, count);
      counter.holes = counter.holes.filter((hole) => hole >= count && hole < counter.next);
      // a doubt raised while the node was being asked is not answered by this count
      counter.answered = Math.max(counter.answered, doubts);
      return count;
    });
  });

/** Reads the node's count when the counter is in doubt. */
export const settle = (counter: Counter): Effect.Effect<void, Error, Transport> =>
  Effect.suspend(() => (inDoubt(counter) ? Effect.asVoid(read(counter)) : Effect.void)).pipe(
    Semaphore.withPermit(counter.lock),
  );

/** Takes the next nonce: the lowest one given back, or the first never handed out. */
export const take = (counter: Counter): number => {
  const [hole, ...rest] = counter.holes;
  if (hole !== undefined) counter.holes = rest;
  const nonce = hole ?? counter.next++;
  counter.taken.set(nonce, undefined);
  return nonce;
};

/**
 * The nonce {@link take} would give, without taking it. A counter in doubt
 * asks the node and keeps nothing of the answer: looking changes nothing.
 */
export const peek = (counter: Counter): Effect.Effect<number, Error, Transport> =>
  Effect.suspend(() =>
    inDoubt(counter)
      ? Effect.map(count(counter), (count) => {
          const next = after(counter, count);
          return counter.holes.find((hole) => hole >= count && hole < next) ?? next;
        })
      : Effect.succeed(counter.holes[0] ?? counter.next),
  );

/** Gives a nonce back: nothing was sent with it, so the next {@link take} gives it again. */
export const release = (counter: Counter, nonce: number): void => {
  counter.taken.delete(nonce);
  counter.next = Math.max(counter.next, nonce + 1);
  if (nonce < counter.floor) return;
  counter.holes = [...new Set([...counter.holes, nonce])].sort((a, b) => a - b);
};

/** Leaves a nonce out of those given back, and says whether it was one. */
const claimed = (counter: Counter, nonce: number): boolean => {
  const { holes } = counter;
  counter.holes = holes.filter((hole) => hole !== nonce);
  return counter.holes.length < holes.length;
};

/** The counter is at least past a nonce, which nothing else is to take. */
const pass = (counter: Counter, nonce: number): void => {
  counter.next = Math.max(counter.next, nonce + 1);
  counter.holes = counter.holes.filter((hole) => hole !== nonce);
};

/** Something is mined at a nonce, so at every one below it. */
export const mined = (counter: Counter, nonce: number): void => {
  counter.floor = Math.max(counter.floor, nonce + 1);
  counter.next = Math.max(counter.next, counter.floor);
  counter.holes = counter.holes.filter((hole) => hole >= counter.floor);
};

/** The same gap, once what the node refused there says nothing any more. */
export const unexplained = ({ nonce, warned }: NonNullable<Counter["missing"]>) => ({
  nonce,
  warned,
});

/** Forgets what was sent at a nonce: something else is mined there, or nobody knows. */
export const forget = (counter: Counter, nonce: number): void => {
  counter.sent.delete(nonce);
  if (counter.taken.has(nonce)) counter.taken.set(nonce, undefined);
  if (counter.missing?.nonce === nonce) counter.missing = unexplained(counter.missing);
};

/** The nonce at which a transaction is kept, or was before the one on its way. */
const nonceOf = ({ sent, taken }: Counter, hash: Hash.Hash): number | undefined => {
  for (const kept of [sent, taken]) {
    for (const [nonce, before] of kept) if (before?.hash === hash) return nonce;
  }
  return undefined;
};

/** How long what the node said of a transaction is good for: two looks of a wait, in milliseconds. */
const SAID_FOR = 30_000;

/**
 * What is known of a transaction that is in no block. What is at its nonce answers for it, itself or
 * what was sent in its place: one of the two is mined there, and that says what became of it.
 */
export const word = (
  counter: Counter,
  { hash, nonce }: { readonly hash: Hash.Hash; readonly nonce: number | undefined },
  now: number,
): Word | undefined => {
  const { missing } = counter;
  const at = nonceOf(counter, hash) ?? nonce;
  if (at === undefined) return undefined;
  if (missing?.nonce === at && missing.refused !== undefined) return missing.refused.error;
  const isRecent = (time: number) => now - time < SAID_FOR;
  const kept = counter.sent.get(at) ?? counter.taken.get(at);
  if (kept?.raw === undefined) {
    if (kept?.isTaken) return "elsewhere";
  } else if (isRecent(kept.at)) return "here";
  return at < counter.counted.next && isRecent(counter.counted.at) ? "here" : undefined;
};

/**
 * What a wait concluded of a transaction, and the nonce it had when it is kept here.
 *
 * What is kept at a nonce may be another transaction than the one waited for: its replacement, or
 * the one that was to replace it. It stays only when it is what is mined there. The program was told
 * that the payment is over, and may have signed it again.
 */
export const over = (counter: Counter, { hash, nonce, became, by }: Over): number | undefined => {
  const kept = nonceOf(counter, hash);
  const at = nonce ?? kept;
  if (at === undefined) return undefined;
  if (became !== "lost") {
    mined(counter, at);
    const there = became === "mined" ? hash : by;
    if (there === undefined || nonceOf(counter, there) !== at) forget(counter, at);
  } else if (kept !== undefined) {
    forget(counter, kept);
    if (kept < counter.floor) {
      // the node has nothing there: what was mined at it, or above, is not any more
      counter.floor = kept;
      doubt(counter);
    }
    if (!counter.taken.has(kept)) release(counter, kept);
  }
  return kept;
};

/**
 * Whether a send ended on a refusal that leaves no doubt: nothing went out, and the nonce is as
 * free as before. No answer, a nonce the node says is used, a send cut short: only the node knows
 * where the account stands then.
 */
export const isRefused = (exit: Exit.Exit<unknown, unknown>): boolean =>
  Option.match(Exit.findErrorOption(exit), {
    onNone: () => false,
    onSome: (error) =>
      Predicate.isTagged(error, "TransportError")
        ? Refusals.isRefusal(error as TransportError, "eth_sendRawTransaction")
        : Refusals.of(error) !== "nonceTooLow",
  });

/**
 * Sends something at a nonce, and keeps what was accepted.
 *
 * What was kept there is forgotten first: from the moment something else may reach the node, the
 * old bytes may be a second payment. They come back when the node refused the new ones.
 */
export const at = <A extends Kept, E, R>(
  counter: Counter,
  nonce: number,
  sending: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      counter.taken.set(nonce, counter.sent.get(nonce));
      counter.sent.delete(nonce);
      // one that was given back is no other send's from here on
      return claimed(counter, nonce);
    }),
    () => sending,
    (wasHole, exit) =>
      Effect.sync(() => {
        const before = counter.taken.get(nonce);
        counter.taken.delete(nonce);
        if (Exit.isSuccess(exit)) return keep(counter, nonce, exit.value);
        if (!isRefused(exit)) return doubt(counter);
        if (before !== undefined) counter.sent.set(nonce, before);
        if (wasHole) release(counter, nonce);
      }),
  );

/**
 * Sends something in place of what was sent at a nonce, unless the nonce is used: something is known
 * to be mined there, or this program sent something there that is not among what it `replaces`.
 * Nothing is sent then, whatever a reorg does: the program may have signed the payment again.
 *
 * Two of them at one nonce go one after the other. A cancellation and a raise asked for at once
 * would both be accepted, and the last one is what is mined.
 */
export const instead = <A, E, R>(
  counter: Counter,
  nonce: number,
  replaces: ReadonlyArray<Hash.Hash>,
  sending: Effect.Effect<A, E, R>,
): Effect.Effect<A | undefined, E, R> =>
  Effect.suspend(() => {
    const gate = counter.gates.get(nonce) ?? Semaphore.makeUnsafe(1);
    counter.gates.set(nonce, gate);
    return Effect.suspend((): Effect.Effect<A | undefined, E, R> => {
      if (nonce < counter.floor) return Effect.undefined;
      const content = counter.sent.get(nonce)?.content;
      return content === undefined || replaces.includes(content) ? sending : Effect.undefined;
    }).pipe(Semaphore.withPermit(gate));
  });

/** The send of a nonce went through. What it sent is kept already when the signer sent it. */
export const used = (counter: Counter, nonce: number): void => {
  counter.taken.delete(nonce);
  if (!counter.sent.has(nonce)) {
    keep(counter, nonce, { hash: undefined, raw: undefined, isTaken: false });
  }
};

/** Keeps what was accepted, whoever chose its nonce. */
const keep = (counter: Counter, nonce: number, sent: Kept): void => {
  counter.sent.set(nonce, sent);
  pass(counter, nonce);
  // What is over is forgotten when the count is read: now and then, for a program that asks nothing.
  if (counter.sent.size % (2 * KEPT) === 0) doubt(counter);
};

/**
 * Forgets what was sent, and leaves a look that hangs. The next nonce is read of the node: its
 * count, whatever it is, unless something is on its way there.
 */
export const reset = (counter: Counter): void => {
  counter.sent.clear();
  for (const nonce of counter.taken.keys()) counter.taken.set(nonce, undefined);
  counter.floor = 0;
  counter.counted = never;
  counter.looking = undefined;
  doubt(counter);
};

/**
 * The nonces given back that an accepted transaction waits behind: a node
 * mines nothing above a nonce that was never sent.
 */
export const gaps = (counter: Counter): Effect.Effect<ReadonlyArray<number>, Error, Transport> =>
  Effect.map(settle(counter), () => counter.holes.filter((hole) => hole < top(counter)));

/** Takes one nonce among those given back. `false` when a send took it first. */
export const claim = (counter: Counter, nonce: number): boolean => {
  const isHole = claimed(counter, nonce);
  if (isHole) counter.taken.set(nonce, undefined);
  return isHole;
};
