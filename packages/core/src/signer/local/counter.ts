/**
 * The nonce counters of the signers that sign here: one per transport, chain and account.
 *
 * ```text
 * the next nonce       above all of these:
 *   the count          eth_getTransactionCount(account, "pending"): read once, then when something
 *                      puts the counter in doubt, and at each look of look.ts
 *   what is kept       the last transaction a node accepted at each nonce, until it is over
 *   what is on its way, or handed out to a send that is not over
 *   what was cut       whether the node has it is asked with the next count
 *   the floor          a wait saw a transaction mined below it, or the node said so
 *
 * one send at a time at a nonce, whoever chose it: what is kept there is looked at when its turn
 * comes. Of two that cross, a node may take either
 *
 * it may go back       to a nonce nothing of ours is at. What was sent there is over, or was
 *                      another program's, and only one of the two can be mined
 *
 * what is kept at a nonce, once a wait or the node says what became of it
 *   it is mined        it stays, 64 nonces deep below what is mined: a reorg takes blocks back
 *   another one is     it is forgotten
 *   it reverted        the same: the program was told that it is over, and may have signed again
 *   it is lost         the same, and its nonce is given back: the next one sent takes it
 *   replaced here      before the new one leaves
 *
 * what was cut         by a timeout, a race or a scope that closes, once it left and before the node
 *                      answered: the program has no pending, and may sign the payment again. These
 *                      bytes are never sent again. Accepted, it is kept as above, cut or not.
 *                      eth_getTransactionByHash, at each read of a count that is not past it:
 *   there              its nonces are nobody else's
 *   not there          they are given back, once it had 3 seconds to arrive
 *   no answer          the count is not known either
 * ```
 *
 * what has a time limit (EIP-8141), once a block is past it: no block takes it any more
 *   kept, or cut         it is forgotten, and its nonce is given back
 *   its nonce            is the next one sent's, also when the count of the node is past it: that
 *                        count has it for as long as eth_getTransactionByHash gives it
 *
 * A transaction in which the account authorizes (EIP-7702) takes several nonces: its own, and the
 * ones after it. They are nobody else's until it is over, or another one takes its place. What was
 * sent at one of them stays kept there: it is mined if that one never is.
 *
 * A nonce is given back by whoever has it last: a send that has it, or is on its way there, what is
 * kept there, one that authorizes there, or what was cut there.
 */
import { Clock, Effect, Exit, Option, Predicate, Semaphore } from "effect";
import type { RpcError } from "../../errors/RpcError.ts";
import type { TransportError } from "../../errors/TransportError.ts";
import { ask } from "../../internal/ask.ts";
import type { Over, Word } from "../../internal/lookout.ts";
import { perTransport } from "../../internal/perTransport.ts";
import { reworded } from "../../internal/reworded.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { type Error, Transport } from "../../transport/service.ts";
import * as Refusals from "../refusals.ts";
import { isKnown } from "./deliver.ts";

/** A transaction the node may have. */
interface Known {
  readonly hash: Hash.Hash;
  /** What it does, when a press may replace it. Not what was cut: the program has no pending of it. */
  readonly content: Hash.Hash | undefined;
  /** How many nonces it takes: its own, and those of its authorizations. */
  readonly count: number;
  /** The last second it may be in a block, when it says one. */
  readonly until?: bigint | undefined;
}

/**
 * What was accepted at a nonce. Its signed bytes, to be sent again if the node forgets it, unless
 * it did not go to the node: they are not the node's to have. Nor has it a hash when a program sent
 * it itself, at a nonce it had from `Nonces.use`.
 */
export type Sent = {
  /** What it does, as one hash: `internal/content.ts`. */
  readonly content?: Hash.Hash;
  /** The last second it may be in a block, when it says one. */
  readonly until?: bigint;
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

/** The same, as it is kept at its nonce. */
type Kept = Sent & {
  /** How many nonces it takes: its own, then those of its authorizations. */
  count: number;
  /**
   * What else the node may have there. What was there before, when this one was cut short: the node
   * may have refused this one. And what was cut before this one: it may arrive after it.
   */
  readonly before: ReadonlyArray<Known>;
};

/** What left for a node and was cut before its answer, and what it was to replace. */
interface Cut extends Known {
  readonly nonce: number;
  /** When it was cut, in milliseconds. */
  readonly at: number;
}

/** Something that is on its way to the node. */
interface Going {
  /** The floor, if the node takes it: its nonce, or the first above what is mined since it left. */
  floor: number;
}

/** A nonce the node has nothing at, below one of ours, or below one that is known to be mined. */
export interface Gap {
  readonly nonce: number;
  /** What was accepted at it, and why the node refuses it now. */
  readonly refused?: { readonly hash: Hash.Hash; readonly error: RpcError };
  /** Whether the program sent something there itself: a relay may have it. */
  readonly isTheirs?: boolean;
}

/** Where an account stands on a chain, as its signers know it. */
export interface Counter {
  readonly account: Address.Address;
  readonly chainId: number;
  /** The first nonce above all that is known of: nothing was sent there, or it is over. */
  next: number;
  /**
   * The nonces handed out and given back, lowest first, until something is sent there. Those below
   * `next` are the next ones handed out. One above it is free like all of them, and is kept for
   * when a program sends something above it: nobody else would know that it is free.
   */
  holes: ReadonlyArray<number>;
  /** The last transaction accepted at each nonce, until it is over. */
  readonly sent: Map<number, Kept>;
  /** What was cut, until it is over, or the node does not have it, or something else is sent there. */
  cut: ReadonlyArray<Cut>;
  /**
   * What had no time left when it was forgotten, by its nonce, for as long as the node has it, and
   * counts it.
   */
  readonly expired: Map<number, Hash.Hash>;
  /**
   * The nonces handed out, each until the send that has it is over, and what this signer sent there
   * meanwhile: something that was accepted, or that left and was cut.
   */
  readonly handed: Map<number, "nothing" | "cut" | "accepted">;
  /** The nonces something is on its way to, with what was kept at the one it replaces. */
  readonly taken: Map<number, Kept | undefined>;
  /** All that is on its way. */
  readonly going: Set<Going>;
  /** The turns at each nonce, for as long as a send has or awaits one: see {@link inTurn}. */
  readonly turns: Map<number, { readonly turn: Semaphore.Semaphore; asked: number }>;
  /** The first nonce above all that is known to be mined, unless the chain went back. */
  floor: number;
  /**
   * The highest the floor ever was. Below it, a program was told once that what it sent is over,
   * and may have signed it again: nothing is sent there in place of another, whatever a reorg does.
   */
  closed: number;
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
const counters = perTransport(() => new Map<string, Counter>());

/** The counter of an account on a chain, for the transport in context. */
export const of = (
  account: Address.Address,
  chainId: number,
): Effect.Effect<Counter, never, Transport> =>
  Transport.use((transport) =>
    Effect.sync(() => {
      const ofTransport = counters(transport);
      const key = `${chainId}:${account}`;
      const counter: Counter = ofTransport.get(key) ?? {
        account,
        chainId,
        next: 0,
        holes: [],
        sent: new Map(),
        cut: [],
        expired: new Map(),
        handed: new Map(),
        taken: new Map(),
        going: new Set(),
        turns: new Map(),
        floor: 0,
        closed: 0,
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
const countOf = (counter: Counter) => ask(getTransactionCount(counter.account, "pending"));

/** Whether the node is to be asked before the next nonce is taken. */
export const inDoubt = (counter: Counter) => counter.answered < counter.doubts;

/** The counter may be wrong: the node's count is read again before the next nonce is taken. */
export const doubt = (counter: Counter): void => {
  counter.doubts++;
};

/** What is kept at a nonce, or was before the one on its way. */
const keptAt = ({ sent, taken }: Counter, nonce: number): Kept | undefined =>
  sent.get(nonce) ?? taken.get(nonce);

/** The nonce of what is kept, or was before the one on its way, and `is` what is looked for. */
const nonceWhere = (
  { sent, taken }: Counter,
  is: (kept: Kept, nonce: number) => boolean,
): number | undefined => {
  for (const all of [sent, taken]) {
    for (const [nonce, kept] of all) if (kept !== undefined && is(kept, nonce)) return nonce;
  }
  return undefined;
};

/** The nonce at which a transaction is kept. */
const nonceOf = (counter: Counter, hash: Hash.Hash): number | undefined =>
  nonceWhere(counter, (kept) => kept.hash === hash);

/** The nonce of the transaction that authorizes at a nonce, whatever else was sent there. */
export const authorOf = (counter: Counter, nonce: number): number | undefined =>
  nonceWhere(counter, ({ count }, at) => at < nonce && nonce < at + count);

/** The first nonce above what was accepted or cut, and is not over. */
const top = ({ sent, taken, cut }: Counter): number => {
  let top = 0;
  for (const { nonce, count } of cut) top = Math.max(top, nonce + count);
  for (const all of [sent, taken]) {
    for (const [nonce, kept] of all)
      if (kept !== undefined) top = Math.max(top, nonce + kept.count);
  }
  return top;
};

/** The next nonce of an account the node counts `count` transactions of. */
const after = (counter: Counter, count: number): number => {
  let next = Math.max(count, counter.floor, top(counter));
  for (const nonce of counter.handed.keys()) next = Math.max(next, nonce + 1);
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
  counter.sent.size + counter.cut.length > KEPT
    ? ask(getTransactionCount(counter.account, "latest"))
    : Effect.succeed(0);

/** What was cut and may be at a nonce. */
const cutAt = ({ cut }: Pick<Counter, "cut">, nonce: number): ReadonlyArray<Cut> =>
  cut.filter((each) => nonce >= each.nonce && nonce < each.nonce + each.count);

/** Whether something that was cut may be at a nonce. */
export const isCut = (counter: Pick<Counter, "cut">, nonce: number): boolean =>
  cutAt(counter, nonce).length > 0;

/** Whether something was accepted at a nonce, or authorizes there. */
const isUsed = (counter: Counter, nonce: number): boolean =>
  counter.sent.has(nonce) || authorOf(counter, nonce) !== undefined;

/**
 * Whether something is on its way to a nonce, or will be: a send has the nonce, and nothing else was
 * accepted there since.
 */
export const isAwaited = (counter: Counter, nonce: number): boolean =>
  counter.taken.has(nonce) || (counter.handed.has(nonce) && !isUsed(counter, nonce));

/** Whether nothing that is known of is at a nonce, or on its way there, and no send has it. */
const isNobodys = (counter: Counter, nonce: number): boolean =>
  !isAwaited(counter, nonce) && !isUsed(counter, nonce) && !isCut(counter, nonce);

/** How long what was cut may be on its way, in milliseconds. */
const ARRIVES_IN = 3_000;

/** Nobody said whether the node has what was cut: what to do. */
const unsaid =
  ({ nonce, hash }: Cut) =>
  (said: string) =>
    `The node does not say whether it has ${hash} (nonce ${nonce}), a send that was cut: ${said}. Nothing else is sent until it does. To go on, send at that nonce with fields: { nonce: ${nonce} }: only one of the two can be paid`;

/** Whether the node has what was cut. "No" is believed once it had the time to arrive. */
const isThere = Effect.fnUntraced(function* (cut: Cut) {
  for (let pause = 200; ; pause *= 2) {
    const there = yield* isKnown(cut.hash);
    const left = cut.at + ARRIVES_IN - (yield* Clock.currentTimeMillis);
    if (there || left <= 0) return there;
    yield* Effect.sleep(Math.min(left, pause));
  }
});

/**
 * The node's count, what was cut that the node does not have, and the nonces it counts for what has
 * no time left. It is not asked about what was cut below the count, nor where something is on its
 * way.
 */
const asked = Effect.fnUntraced(function* (counter: Counter) {
  const count = yield* countOf(counter);
  const known = Math.max(count, counter.floor);
  const open = counter.cut.filter(
    ({ nonce, count }) => nonce + count > known && !counter.taken.has(nonce),
  );
  const has = yield* Effect.forEach(
    open,
    (cut) => Effect.mapError(isThere(cut), (error) => reworded(error, unsaid(cut))),
    {
      concurrency: "unbounded",
    },
  );
  const counted = [...counter.expired].filter(([nonce]) => nonce < count);
  const stays = yield* Effect.filter(counted, ([, hash]) => isKnown(hash));
  return {
    count,
    gone: open.filter((_, index) => !has[index]),
    stays: stays.map(([nonce]) => nonce),
  };
});

const noncesOf = (cut: ReadonlyArray<Cut>) => cut.flatMap(({ nonce, count }) => span(nonce, count));

/**
 * What the next nonces are by the node's count. Those of what is `gone` are given back. Those the
 * node counts for something that has no time left, and `stays` in its pool, are free all the same.
 */
const by = (
  counter: Counter,
  count: number,
  gone: ReadonlyArray<Cut>,
  stays: ReadonlyArray<number>,
) => {
  const cut = counter.cut.filter((each) => !gone.includes(each));
  const next = after({ ...counter, cut }, count);
  const back = noncesOf(gone).filter((at) => isNobodys({ ...counter, cut }, at));
  const known = Math.max(count, counter.floor);
  const holes = inOrder([...counter.holes, ...back]).filter(
    (at) => at >= known || (at >= counter.floor && stays.includes(at)),
  );
  return { cut, next, holes };
};

/** Reads the node's count, and what the next nonce is by it. */
export const read = (counter: Counter): Effect.Effect<number, Error, Transport> =>
  Effect.suspend(() => {
    const { doubts } = counter;
    const all = Effect.all([asked(counter), past(counter), Clock.currentTimeMillis], {
      concurrency: "unbounded",
    });
    return Effect.map(all, ([{ count, gone, stays }, past, at]) => {
      if (counter.doubts === doubts) counter.counted = { next: count, at };
      // not when it was put in doubt since: `reset` says that the chain was taken back
      if (counter.doubts === doubts) mined(counter, past - 1);
      for (const nonce of counter.sent.keys()) {
        if (nonce < counter.floor - KEPT) counter.sent.delete(nonce);
      }
      for (const nonce of counter.expired.keys()) {
        if (nonce < count && !stays.includes(nonce)) counter.expired.delete(nonce);
      }
      // nor does the answer hold while something is on its way there: it may be refused
      const isOpen = ({ nonce }: Cut) => !counter.taken.has(nonce);
      Object.assign(counter, by(counter, count, gone.filter(isOpen), stays));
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

/** The nonces of a transaction: its own, and one for each authorization of the account in it. */
const span = (nonce: number, count: number): ReadonlyArray<number> =>
  Array.from({ length: count }, (_, index) => nonce + index);

/** Nonces in order, each once. */
const inOrder = (nonces: ReadonlyArray<number>) => [...new Set(nonces)].sort((a, b) => a - b);

/**
 * The nonce the next send takes: the lowest one given back, or the first above all of them. Not one
 * that a send asks for itself, at this moment, nor one where something was cut. A transaction that
 * takes several has them in a row.
 */
const free = (counter: Counter, count: number, from = counter): number => {
  const isFree = (nonce: number) =>
    !counter.turns.has(nonce) &&
    !isCut(from, nonce) &&
    (nonce >= from.next || from.holes.includes(nonce));
  const isAll = (nonce: number) => span(nonce, count).every(isFree);
  let nonce = Math.min(from.holes.find(isAll) ?? from.next, from.next);
  while (!isAll(nonce)) nonce++;
  return nonce;
};

/** The nonce {@link take} would give now, by what is known of the account. */
export const next = (counter: Counter): number => free(counter, 1);

/** Takes the next nonce, or as many as a transaction needs, and gives the first. */
export const take = (counter: Counter, count = 1): number => {
  const nonce = free(counter, count);
  // passed over, for a transaction that needs several in a row: the next one takes it. Not one that
  // something is on its way to, or was cut at: the end of that send says whether it is free, or the
  // next count
  const passed = span(counter.next, nonce - counter.next).filter(
    (at) => !counter.taken.has(at) && !isCut(counter, at),
  );
  counter.holes = inOrder([...counter.holes, ...passed]);
  for (const at of span(nonce, count)) {
    pass(counter, at);
    counter.handed.set(at, "nothing");
  }
  return nonce;
};

/**
 * The nonce {@link take} would give, without taking it. A counter in doubt
 * asks the node and keeps nothing of the answer: looking changes nothing.
 */
export const peek = (counter: Counter, count = 1): Effect.Effect<number, Error, Transport> =>
  Effect.suspend(() =>
    inDoubt(counter)
      ? Effect.map(asked(counter), ({ count: known, gone, stays }) =>
          free(counter, count, { ...counter, ...by(counter, known, gone, stays) }),
        )
      : Effect.sync(() => free(counter, count)),
  );

/**
 * Gives nonces back: the next {@link take} gives them again. Not one that something else was sent at
 * since, or where a send was cut: the node says what became of it.
 */
const giveBack = (counter: Counter, nonce: number, count = 1): void => {
  const free = span(nonce, count).filter((at) => at >= counter.floor && isNobodys(counter, at));
  counter.holes = inOrder([...counter.holes, ...free]);
};

/** The send of these nonces is over, and sent nothing with them. */
export const release = (counter: Counter, nonce: number, count = 1): void => {
  for (const at of span(nonce, count)) counter.handed.delete(at);
  giveBack(counter, nonce, count);
};

/** Whether a send has a nonce, and nothing this signer sent there since may be what is mined. */
export const isUnsent = (counter: Counter, nonce: number): boolean =>
  counter.handed.get(nonce) === "nothing";

/** Leaves a nonce out of those given back, and says whether it was one. */
const dropHole = (counter: Counter, nonce: number): boolean => {
  const { holes } = counter;
  counter.holes = holes.filter((hole) => hole !== nonce);
  return counter.holes.length < holes.length;
};

/** The counter is at least past a nonce, which nothing else is to take. */
const pass = (counter: Counter, nonce: number): void => {
  counter.next = Math.max(counter.next, nonce + 1);
  dropHole(counter, nonce);
};

/** Something is mined at a nonce, so at every one below it. */
export const mined = (counter: Counter, nonce: number): void => {
  counter.floor = Math.max(counter.floor, nonce + 1);
  counter.closed = Math.max(counter.closed, counter.floor);
  counter.next = Math.max(counter.next, counter.floor);
  counter.holes = counter.holes.filter((hole) => hole >= counter.floor);
  counter.cut = counter.cut.filter(({ nonce, count }) => nonce + count > counter.floor);
  for (const going of counter.going) going.floor = Math.max(going.floor, nonce + 1);
};

/** How many transactions of the account are mined. */
export const minedBy = (counter: Counter): Effect.Effect<number, Error, Transport> =>
  Effect.suspend(() => {
    const { doubts } = counter;
    return Effect.map(ask(getTransactionCount(counter.account, "latest")), (count) => {
      // not when it was put in doubt since: `reset` says that the chain was taken back
      if (counter.doubts === doubts) mined(counter, count - 1);
      return count;
    });
  });

/**
 * Whether something that was accepted or cut may wait for a block, or is on its way to the node,
 * when `count` transactions are mined.
 */
export const isWaiting = (counter: Counter, count: number): boolean =>
  Math.max(top(counter), ...[...counter.taken.keys()].map((nonce) => nonce + 1)) > count;

/** Nothing is mined at a nonce, nor above it. If something was, the chain went back. */
const unmined = (counter: Counter, nonce: number): void => {
  if (nonce >= counter.floor) return;
  counter.floor = nonce;
  doubt(counter);
};

/** Gives back the nonces `from` one on, up to `to`: nothing authorizes there any more. */
const unauthorized = (counter: Counter, from: number, to: number): void => {
  giveBack(counter, from, to - from);
  // something was cut there, and may be what the node has there now
  if (span(from, to - from).some((at) => isCut(counter, at))) doubt(counter);
};

/** The authorizations of what is kept at a nonce were not used, `from` one on: they never will be. */
export const unauthorize = (counter: Counter, nonce: number, from: number): void => {
  const kept = keptAt(counter, nonce);
  if (kept === undefined) return;
  const to = nonce + kept.count;
  kept.count = from - nonce;
  unauthorized(counter, from, to);
};

/** The same gap, once what the node refused there says nothing any more. */
export const unexplained = ({ nonce, warned }: NonNullable<Counter["missing"]>) => ({
  nonce,
  warned,
});

/** Forgets what was sent at a nonce: something else is mined there, or nobody knows. */
export const forget = (counter: Counter, nonce: number): void => {
  const count = keptAt(counter, nonce)?.count ?? 1;
  counter.sent.delete(nonce);
  // nor does it come back when what is on its way in its place is refused
  if (counter.taken.has(nonce)) counter.taken.set(nonce, undefined);
  unauthorized(counter, nonce + 1, nonce + count);
  // an authorization stands when its transaction reverted: the node says whether it was used
  if (count > 1) doubt(counter);
  if (counter.missing?.nonce === nonce) counter.missing = unexplained(counter.missing);
};

/** Each transaction once: the last one of a hash. */
const once = <A extends Known>(all: ReadonlyArray<A>): ReadonlyArray<A> => [
  ...new Map(all.map((each) => [each.hash, each])).values(),
];

/** What is kept at a nonce, and what may be there in its place. */
const knownAt = (counter: Counter, nonce: number): ReadonlyArray<Known> => {
  const kept = keptAt(counter, nonce);
  if (kept === undefined) return [];
  const { hash, content, count, until, before } = kept;
  return hash === undefined ? before : once([...before, { hash, content, count, until }]);
};

/** What may still arrive at a nonce, once something else is accepted there. */
const lateAt = (counter: Counter, nonce: number): ReadonlyArray<Known> => {
  const kept = counter.sent.get(nonce);
  if (kept === undefined) return [];
  const isAccepted = kept.raw === undefined ? kept.isTaken : kept.at > Number.NEGATIVE_INFINITY;
  return isAccepted ? kept.before : knownAt(counter, nonce);
};

/**
 * Keeps what was accepted at a nonce no more, and gives it, for the node to say whether it has it.
 * What the node was not given stays: it cannot say.
 */
const unsure = (counter: Counter, nonce: number): ReadonlyArray<Known> => {
  if (counter.sent.get(nonce)?.raw === undefined) return [];
  const known = knownAt(counter, nonce);
  counter.sent.delete(nonce);
  return known;
};

/** What the node may have at a nonce, of what was sent there from here. */
const allAt = (counter: Counter, nonce: number): ReadonlyArray<Known> =>
  once([...counter.cut.filter((cut) => cut.nonce === nonce), ...knownAt(counter, nonce)]);

/** The hashes of what the node may have at a nonce, of what was sent there from here. */
export const hashesAt = (counter: Counter, nonce: number): ReadonlyArray<Hash.Hash> =>
  allAt(counter, nonce).map(({ hash }) => hash);

/**
 * How long what the node said of a transaction is good for: two looks of a wait, in milliseconds.
 */
const SAID_FOR = 30_000;

/**
 * What is known of a transaction that is in no block. What is at its nonce answers for it, itself
 * or what was sent in its place: one of the two is mined there, and that says what became of it.
 *
 * It answers for as long as a send has that nonce, or something is on its way there: the node may
 * have it before it says so. Then for 30 seconds after the node took it or counted it. Then the wait
 * asks the node itself, by the hashes it has and by what is pending at the nonce: tx/wait/known.ts.
 */
export const word = (
  counter: Counter,
  { hash, nonce }: { readonly hash: Hash.Hash; readonly nonce: number | undefined },
  now: number,
): Word | undefined => {
  const { missing } = counter;
  const at = nonceOf(counter, hash) ?? nonce;
  if (at === undefined) return undefined;
  if (isAwaited(counter, at)) return "here";
  if (missing?.nonce === at && missing.refused !== undefined) return missing.refused.error;
  const isRecent = (time: number) => now - time < SAID_FOR;
  const kept = counter.sent.get(at);
  if (kept?.raw === undefined) {
    if (kept?.isTaken) return "elsewhere";
  } else if (isRecent(kept.at)) return "here";
  return at < counter.counted.next && isRecent(counter.counted.at) ? "here" : undefined;
};

/**
 * What a wait concluded of a transaction, and the nonce it had when it is kept here.
 *
 * What is kept at a nonce may be another transaction than the one waited for: its replacement, or
 * the one that was to replace it. It stays only when it is what is mined there. The program was
 * told that the payment is over, and may have signed it again.
 */
export const over = (counter: Counter, { hash, nonce, became, by }: Over): number | undefined => {
  // Lost, it takes what is kept at its nonce along, whatever that is: a wait that does not know of
  // a raise asked for the first one, and the program may now sign the payment again. What another
  // raise on its way is to replace is kept too: it would be back when that one is refused.
  const there = nonce === undefined ? undefined : keptAt(counter, nonce);
  const isLost = became === "lost" && there !== undefined;
  const kept = nonceOf(counter, hash) ?? (isLost ? nonce : undefined);
  const at = nonce ?? kept;
  if (at === undefined) return undefined;
  if (became !== "lost") {
    const settled = became === "mined" ? hash : by;
    // one that was replaced, or cut, may be the one that is mined: it took all its nonces too
    const ours = allAt(counter, at).find((each) => each.hash === settled);
    mined(counter, at + (ours?.count ?? 1) - 1);
    if (ours === undefined || ours.hash !== keptAt(counter, at)?.hash) forget(counter, at);
  } else if (kept !== undefined) {
    unmined(counter, kept);
    forget(counter, kept);
    giveBack(counter, kept);
  }
  // what was cut there may be lost too
  if (became === "lost" && isCut(counter, at)) doubt(counter);
  return kept;
};

/** What was accepted or cut from a nonce on, and says until when it may be in a block. */
const limited = (counter: Counter, from: number) =>
  [
    ...[...counter.sent].map(([nonce, { hash, until }]) => ({ nonce, hash, until })),
    ...counter.cut,
  ].filter(({ nonce, until }) => nonce >= from && until !== undefined);

/** Whether something above the first `count` transactions of the account has a time limit. */
export const hasLimit = (counter: Counter, count: number): boolean =>
  limited(counter, count).length > 0;

/**
 * Forgets what no block takes any more, above the first `count` transactions of the account, and
 * gives its nonces back. `time` is that of the last block.
 */
export const expire = (counter: Counter, count: number, time: bigint): void => {
  for (const { nonce, hash, until } of limited(counter, count)) {
    if (hash === undefined || until! >= time) continue;
    counter.expired.set(nonce, hash);
    if (counter.sent.get(nonce)?.hash === hash) {
      over(counter, { hash, nonce, became: "lost" });
      continue;
    }
    counter.cut = counter.cut.filter((cut) => cut.hash !== hash);
    giveBack(counter, nonce);
  }
};

/** Whether a send ended on "nonce too low": something is mined there, and it is not this one. */
const isTooLow = (exit: Exit.Exit<unknown, unknown>): boolean =>
  Refusals.of(Option.getOrUndefined(Exit.findErrorOption(exit))) === "nonceTooLow";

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
        : !isTooLow(exit),
  });

/**
 * Runs a send when its turn comes at each of its nonces. The turns go once nobody has or awaits
 * one.
 *
 * The highest nonce is waited for first. A send that has its nonces may fill a hole below them, and
 * never above: no two of them wait for each other.
 */
const inTurn = <A, E, R>(
  { turns }: Counter,
  nonces: ReadonlyArray<number>,
  send: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      nonces.map((nonce) => {
        const here = turns.get(nonce) ?? { turn: Semaphore.makeUnsafe(1), asked: 0 };
        turns.set(nonce, here);
        here.asked++;
        return { nonce, here };
      }),
    ),
    (all) => all.reduce((send, { here }) => Semaphore.withPermit(here.turn, send), send),
    (all) =>
      Effect.sync(() => {
        for (const { nonce, here } of all) if (--here.asked === 0) turns.delete(nonce);
      }),
  );

/** Signs something and hands it over. It says what it signed just before that leaves. */
export type Sending<A extends Sent, E, R> = (
  leaves: (signed: Sent) => void,
) => Effect.Effect<A, E, R>;

/**
 * Sends something at a nonce when its turn comes, and keeps what was accepted. It takes `count`
 * nonces from there on. Nothing is sent when what is at one of them then is not what it
 * `mayFollow`.
 *
 * What was kept there is forgotten first: from the moment something else may reach the node, the
 * old bytes may be a second payment. For the same reason, the bytes of a send that is cut before
 * its answer are never sent again, but for one that replaces another: at its nonce it is no second
 * payment, and the first one must not come back.
 */
const place = <A extends Sent, E, R>(
  counter: Counter,
  nonce: number,
  count: number,
  sending: Sending<A, E, R>,
  mayFollow: (kept: Kept | undefined, at: number) => boolean,
  isInstead: boolean,
): Effect.Effect<A | undefined, E, R> => {
  const nonces = span(nonce, count);
  return inTurn(
    counter,
    nonces,
    Effect.acquireUseRelease(
      Effect.sync(() => {
        if (!nonces.every((at) => mayFollow(counter.sent.get(at), at))) return undefined;
        const holes = nonces.filter((at) => dropHole(counter, at));
        // below the next one, and nothing of ours is there: another program may have used it
        const theirs = nonces.filter(
          (at) => at < counter.next && !holes.includes(at) && isNobodys(counter, at),
        );
        for (const at of nonces) counter.taken.set(at, undefined);
        counter.taken.set(nonce, counter.sent.get(nonce));
        counter.sent.delete(nonce);
        const going = { floor: nonce, holes, theirs, signed: undefined as Sent | undefined };
        counter.going.add(going);
        return going;
      }),
      (going): Effect.Effect<A | undefined, E, R> =>
        going === undefined
          ? Effect.undefined
          : sending((signed) => {
              going.signed = signed;
            }),
      (going, exit) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          if (going === undefined) return;
          counter.going.delete(going);
          // read again: a wait or a reset may have forgotten it since
          const kept = counter.taken.get(nonce);
          for (const at of nonces) counter.taken.delete(at);
          if (kept !== undefined) counter.sent.set(nonce, kept);
          if (Exit.isSuccess(exit)) {
            if (counter.handed.has(nonce)) counter.handed.set(nonce, "accepted");
            // The node takes none where something is mined. But what is mined since is: with
            // `Tx.sync`, the answer for a nonce above may be the first one.
            unmined(counter, going.floor);
            return keep(counter, nonce, exit.value!, count);
          }
          const { signed } = going;
          const isOut = signed !== undefined && !isRefused(exit);
          if (isOut) doubt(counter);
          if (isOut && !isTooLow(exit)) {
            // Cut short, and nobody knows whether it arrived.
            if (isUnsent(counter, nonce)) counter.handed.set(nonce, "cut");
            if (isInstead) return keep(counter, nonce, signed, count, knownAt(counter, nonce));
            // The node may have this one, or still what was there. That is not sent again, there or
            // not: the program wanted this one in its place.
            const { hash, until } = signed;
            const cut = hash === undefined ? [] : [{ hash, content: undefined, count, until }];
            const known = [...cut, ...unsure(counter, nonce)];
            counter.cut = once([
              ...counter.cut,
              ...known.map((each) => ({ ...each, nonce, at: now })),
            ]);
            // one of these may authorize at a nonce that was given back since
            counter.holes = counter.holes.filter((hole) => !isCut(counter, hole));
            return;
          }
          if (isOut) mined(counter, nonce);
          // something was cut there before, and nobody asked for it while this one was on its way
          if (nonces.some((at) => isCut(counter, at))) doubt(counter);
          // It went nowhere: refused, cut short before it was signed, or the nonce was used by then.
          // What was free is free again, and what this signer had there may be over. Of any other
          // one, nobody knows more than before.
          const wasOurs = (at: number) =>
            going.holes.includes(at) || (at < counter.next && !going.theirs.includes(at));
          const back = nonces.filter((at) => wasOurs(at) && isNobodys(counter, at));
          for (const at of back) giveBack(counter, at);
          // Unless it was given back before, something else may be there: another program's, or one
          // that a send of this one had meanwhile. The node says so.
          if (back.some((at) => !going.holes.includes(at))) doubt(counter);
        }),
    ),
  );
};

/**
 * Sends something at a nonce its program chose, or that {@link take} gave, whatever is there. It
 * takes `count` nonces from there on.
 */
export const at = <A extends Sent, E, R>(
  counter: Counter,
  nonce: number,
  sending: Sending<A, E, R>,
  count = 1,
) => place(counter, nonce, count, sending, () => true, false) as Effect.Effect<A, E, R>;

/** Sends something at a nonce that was given back, unless a send came to it first. */
export const inHole = <A extends Sent, E, R>(
  counter: Counter,
  nonce: number,
  sending: Sending<A, E, R>,
) =>
  place(counter, nonce, 1, sending, (_, at) => !isUsed(counter, at) && !isCut(counter, at), false);

/**
 * Sends something in place of what was sent at a nonce, or nothing:
 *
 * ```text
 * something was mined there once           the program may have signed the payment again
 * something was cut there                  it may be another payment, that nobody waits for
 * another send has the nonce               it is that one's, whatever was there before
 * what is there is not what it `replaces`  this program sent something else since
 * ```
 *
 * The same holds at the nonces of its authorizations, unless what it replaces authorizes there.
 */
export const instead = <A extends Sent, E, R>(
  counter: Counter,
  nonce: number,
  replaces: ReadonlyArray<Hash.Hash>,
  sending: Sending<A, E, R>,
  count = 1,
) =>
  place(
    counter,
    nonce,
    count,
    sending,
    (kept, at) => {
      if (at < counter.closed || isAwaited(counter, at)) return false;
      const author = authorOf(counter, at);
      if (at > nonce && author !== undefined) return author === nonce;
      // a program that sent something itself said nothing of what it is, nor has it what was cut
      const isIts = ({ content }: Pick<Kept, "content"> | Known) =>
        content !== undefined && replaces.includes(content);
      const isFree = kept === undefined || (at === nonce && isIts(kept));
      return isFree && cutAt(counter, at).every(isIts);
    },
    true,
  );

/**
 * The send of a nonce went well: something is there. What this signer sent there is kept already, or
 * is over. When nothing of it was accepted, the program sent something itself: a relay may have
 * that, and show it to nobody. It is kept from here on.
 */
export const used = (counter: Counter, nonce: number, count = 1): void => {
  const isTheirs = counter.handed.has(nonce) && counter.handed.get(nonce) !== "accepted";
  for (const at of span(nonce, count)) counter.handed.delete(at);
  if (isTheirs) keep(counter, nonce, { hash: undefined, raw: undefined, isTaken: false }, count);
  // what this signer sent may be lost by now, or something else in its place
  giveBack(counter, nonce, count);
  // the program says that its send went well: the node says whether something is there
  if (counter.holes.includes(nonce)) doubt(counter);
};

/**
 * Keeps what was accepted, whoever chose its nonce, and how many nonces it takes. `before` is what
 * else the node may have there.
 */
const keep = (
  counter: Counter,
  nonce: number,
  sent: Sent,
  count: number,
  before: ReadonlyArray<Known> = [],
): void => {
  // What was cut there has no nonce any more. It may still arrive, and take the place of this one: a
  // wait asks for it too. No wait knows of what a program sent itself: the node is asked as before.
  // What was cut at the nonce of an authorization of this one may wait there: that nonce is used
  // only once this one is mined.
  const over = counter.cut.filter((cut) => cut.nonce === nonce && sent.hash !== undefined);
  counter.cut = counter.cut.filter((cut) => !over.includes(cut));
  const had = counter.sent.get(nonce)?.count ?? 1;
  const all = once([...over, ...lateAt(counter, nonce), ...before]);
  counter.sent.set(nonce, { ...sent, count, before: all });
  for (const at of span(nonce, count)) pass(counter, at);
  // it takes the place of one that authorized more: nothing uses the nonces after its own
  unauthorized(counter, nonce + count, nonce + had);
  for (const at of noncesOf(over)) giveBack(counter, at);
  // What is over is forgotten when the count is read: now and then, for a program that asks
  // nothing.
  if (counter.sent.size % (2 * KEPT) === 0) doubt(counter);
};

/**
 * Forgets what was sent, and leaves a look that hangs. The next nonce is read of the node: its
 * count, whatever it is, unless something is on its way there.
 */
export const reset = (counter: Counter): void => {
  counter.sent.clear();
  counter.cut = [];
  counter.expired.clear();
  for (const nonce of counter.taken.keys()) counter.taken.set(nonce, undefined);
  counter.floor = 0;
  counter.closed = 0;
  counter.counted = never;
  counter.looking = undefined;
  doubt(counter);
};

/**
 * Whether the account delegates in a transaction that is not mined yet, as far as this counter
 * knows: what `eth_getCode` says of the account is then about to change. The node is asked for
 * the count only when an authorization went out.
 */
export const delegates = (counter: Counter): Effect.Effect<boolean, Error, Transport> =>
  Effect.suspend(() => {
    const isWaiting = ({ count }: Pick<Known, "count">, nonce: number) =>
      count > 1 && nonce + count > counter.floor;
    const waiting = () =>
      nonceWhere(counter, isWaiting) !== undefined ||
      counter.cut.some((cut) => isWaiting(cut, cut.nonce));
    if (!waiting()) return Effect.succeed(false);
    return Effect.map(minedBy(counter), waiting);
  });

/**
 * The nonces given back that an accepted transaction waits behind: a node
 * mines nothing above a nonce that was never sent.
 */
export const gaps = (counter: Counter): Effect.Effect<ReadonlyArray<number>, Error, Transport> =>
  Effect.map(settle(counter), () => counter.holes.filter((hole) => hole < top(counter)));

/** Takes one nonce among those given back. `false` when a send took it first. */
export const claim = (counter: Counter, nonce: number): boolean => {
  const isHole = dropHole(counter, nonce);
  if (isHole) counter.handed.set(nonce, "nothing");
  return isHole;
};
