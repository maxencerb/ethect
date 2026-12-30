/**
 * Where an account stands on a chain: what its counter holds, and what it says of a nonce. Nothing
 * here asks the node, and what changes a counter is in the files beside this one.
 */
import { Effect } from "effect";
import type { RpcError } from "../../../errors/RpcError.ts";
import { type Turns, turns } from "../../../internal/alive.ts";
import { perTransport } from "../../../internal/perTransport.ts";
import type { Shared } from "../../../internal/shared.ts";
import type * as Address from "../../../primitives/Address.ts";
import type * as Hash from "../../../primitives/Hash.ts";
import type * as Hex from "../../../primitives/Hex.ts";
import { type Error, Transport } from "../../../transport/service.ts";

/** A transaction the node may have. */
export interface Known {
  readonly hash: Hash.Hash;
  /**
   * What it does, when a press may replace it. Not what was cut, but by a time limit of `Tx`: the
   * program has no pending of any other.
   */
  readonly content: Hash.Hash | undefined;
  /** How many nonces it takes: its own, and those of its authorizations. */
  readonly count: number;
}

/**
 * What was accepted at a nonce. Its signed bytes, to be sent again if the node forgets it, unless
 * it did not go to the node: they are not the node's to have. Nor has it a hash when a program sent
 * it itself, at a nonce it had from `Nonces.use`.
 */
export type Sent = {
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

/** The same, as it is kept at its nonce. */
export type Kept = Sent & {
  /** How many nonces it takes: its own, then those of its authorizations. */
  count: number;
  /**
   * What else the node may have there. What was there before, when this one was cut short: the node
   * may have refused this one. And what was cut before this one: it may arrive after it.
   */
  readonly before: ReadonlyArray<Known>;
};

/** What left for a node and was cut before its answer, and what it was to replace. */
export interface Cut extends Known {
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
  /** The most nonces one of them ever took: what authorizes at a nonce is fewer than that below it. */
  widest: number;
  /** What was cut, until it is over, or the node does not have it, or something else is sent there. */
  cut: ReadonlyArray<Cut>;
  /**
   * The nonces handed out, each until the send that has it is over, and what this signer sent there
   * meanwhile: something that was accepted, or that left and was cut.
   */
  readonly handed: Map<number, "nothing" | "cut" | "accepted">;
  /** The nonces something is on its way to, with what was kept at the one it replaces. */
  readonly taken: Map<number, Kept | undefined>;
  /** All that is on its way. */
  readonly going: Set<Going>;
  /**
   * How many sends change the code of the account while batches may wait: until they are over, what
   * takes several nonces goes above all of them. `delegation/turns.ts` says when.
   */
  rising: number;
  /** The turns at each nonce, for as long as a send has or awaits one: see {@link inTurn}. */
  readonly turns: Map<number, { readonly turn: Turns; asked: number }>;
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
  /** How many times the count was asked for, and which of those was answered last. */
  asks: number;
  heard: number;
  /** What the node counted last with what is pending, and when, in milliseconds. */
  counted: { readonly next: number; readonly at: number };
  /** Held while the count is read for a nonce: one asks, the others wait for the answer. */
  readonly lock: Turns;
  /** When the last look began, in milliseconds, and the question it is: `look.ts`. */
  looked: number;
  looking: Shared<ReadonlyArray<Gap>, Error, Transport> | undefined;
  /** The first gap of the last look, and when a warning said so. */
  missing: (Gap & { warned: number }) | undefined;
}

/** No count was read yet. */
export const never = { next: 0, at: Number.NEGATIVE_INFINITY };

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
        widest: 1,
        cut: [],
        handed: new Map(),
        taken: new Map(),
        going: new Set(),
        rising: 0,
        turns: new Map(),
        floor: 0,
        closed: 0,
        doubts: 1,
        answered: 0,
        asks: 0,
        heard: 0,
        counted: never,
        lock: turns(1),
        looked: Number.NEGATIVE_INFINITY,
        looking: undefined,
        missing: undefined,
      };
      ofTransport.set(key, counter);
      return counter;
    }),
  );

/** Whether the node is to be asked before the next nonce is taken. */
export const inDoubt = (counter: Counter) => counter.answered < counter.doubts;

/** The counter may be wrong: the node's count is read again before the next nonce is taken. */
export const doubt = (counter: Counter): void => {
  counter.doubts++;
};

/** What is kept at a nonce, or was before the one on its way. */
export const keptAt = ({ sent, taken }: Counter, nonce: number): Kept | undefined =>
  sent.get(nonce) ?? taken.get(nonce);

/** The nonce of what is kept, or was before the one on its way, and `is` what is looked for. */
export const nonceWhere = (
  { sent, taken }: Counter,
  is: (kept: Kept, nonce: number) => boolean,
): number | undefined => {
  for (const all of [sent, taken]) {
    for (const [nonce, kept] of all) if (kept !== undefined && is(kept, nonce)) return nonce;
  }
  return undefined;
};

/** The nonce at which a transaction is kept. The one it was sent with, most of the time. */
export const nonceOf = (
  counter: Counter,
  { hash, nonce }: { readonly hash: Hash.Hash; readonly nonce?: number | undefined },
): number | undefined =>
  nonce !== undefined && keptAt(counter, nonce)?.hash === hash
    ? nonce
    : nonceWhere(counter, (kept) => kept.hash === hash);

/**
 * The nonce of the transaction that authorizes at a nonce, whatever else was sent there. A look asks
 * it of every nonce that waits, so only those near enough are looked at.
 */
export const authorOf = (counter: Counter, nonce: number): number | undefined => {
  for (let at = nonce - counter.widest + 1; at < nonce; at++) {
    if (nonce < at + (keptAt(counter, at)?.count ?? 0)) return at;
  }
  return undefined;
};

/** The first nonce above what was accepted or cut, and is not over. */
export const top = ({ sent, taken, cut }: Counter): number => {
  let top = 0;
  for (const { nonce, count } of cut) top = Math.max(top, nonce + count);
  for (const all of [sent, taken]) {
    for (const [nonce, kept] of all)
      if (kept !== undefined) top = Math.max(top, nonce + kept.count);
  }
  return top;
};

/** Whether the node was given something that is kept. What a relay was given is not the node's. */
export const isShown = ({ sent }: Counter): boolean =>
  [...sent.values()].some(({ raw }) => raw !== undefined);

/** How many nonces below what is mined keep their transaction: a reorg may take that many back. */
export const KEPT = 64;

/** What was cut and may be at a nonce. */
export const cutAt = ({ cut }: Pick<Counter, "cut">, nonce: number): ReadonlyArray<Cut> =>
  cut.filter((each) => nonce >= each.nonce && nonce < each.nonce + each.count);

/** Whether something that was cut may be at a nonce. */
export const isCut = (counter: Pick<Counter, "cut">, nonce: number): boolean =>
  cutAt(counter, nonce).length > 0;

/** Whether something was accepted at a nonce, or authorizes there. */
export const isUsed = (counter: Counter, nonce: number): boolean =>
  counter.sent.has(nonce) || authorOf(counter, nonce) !== undefined;

/**
 * Whether something is on its way to a nonce, or will be: a send has the nonce, and nothing else was
 * accepted there since.
 */
export const isAwaited = (counter: Counter, nonce: number): boolean =>
  counter.taken.has(nonce) || (counter.handed.has(nonce) && !isUsed(counter, nonce));

/** Whether nothing that is known of is at a nonce, or on its way there, and no send has it. */
export const isNobodys = (counter: Counter, nonce: number): boolean =>
  !isAwaited(counter, nonce) && !isUsed(counter, nonce) && !isCut(counter, nonce);

export const noncesOf = (cut: ReadonlyArray<Cut>) =>
  cut.flatMap(({ nonce, count }) => span(nonce, count));

/** The nonces of a transaction: its own, and one for each authorization of the account in it. */
export const span = (nonce: number, count: number): ReadonlyArray<number> =>
  Array.from({ length: count }, (_, index) => nonce + index);

/** Nonces in order, each once. */
export const inOrder = (nonces: ReadonlyArray<number>) =>
  [...new Set(nonces)].sort((a, b) => a - b);

/** Each transaction once: the last one of a hash. */
export const once = <A extends Known>(all: ReadonlyArray<A>): ReadonlyArray<A> => [
  ...new Map(all.map((each) => [each.hash, each])).values(),
];

/** What is kept at a nonce, and what may be there in its place. */
export const knownAt = (counter: Counter, nonce: number): ReadonlyArray<Known> => {
  const kept = keptAt(counter, nonce);
  if (kept === undefined) return [];
  const { hash, content, count, before } = kept;
  return hash === undefined ? before : once([...before, { hash, content, count }]);
};

/** What the node may have at a nonce, of what was sent there from here. */
export const allAt = (counter: Counter, nonce: number): ReadonlyArray<Known> =>
  once([...counter.cut.filter((cut) => cut.nonce === nonce), ...knownAt(counter, nonce)]);

/** The hashes of what the node may have at a nonce, of what was sent there from here. */
export const hashesAt = (counter: Counter, nonce: number): ReadonlyArray<Hash.Hash> =>
  allAt(counter, nonce).map(({ hash }) => hash);
