/**
 * Which nonces are free: the next one, those given back, and what a transaction that is over does
 * to both. Nothing here asks the node.
 */
import type { Over, Word } from "../../../internal/lookout.ts";
import type * as Hash from "../../../primitives/Hash.ts";
import {
  type Counter,
  doubt,
  keptAt,
  nonceOf,
  isCut,
  isAwaited,
  isNobodys,
  span,
  inOrder,
  allAt,
} from "./state.ts";

/**
 * The nonce the next send takes: the lowest one given back, or the first above all of them. Not one
 * that a send asks for itself, at this moment, nor one where something was cut. A transaction that
 * takes several has them in a row.
 */
export const free = (counter: Counter, count: number, from = counter): number => {
  const isFree = (nonce: number) =>
    !counter.turns.has(nonce) &&
    !isCut(from, nonce) &&
    (nonce >= from.next || from.holes.includes(nonce));
  const isAll = (nonce: number) => span(nonce, count).every(isFree);
  const hole = count > 1 && counter.rising > 0 ? undefined : from.holes.find(isAll);
  let nonce = Math.min(hole ?? from.next, from.next);
  while (!isAll(nonce)) nonce++;
  return nonce;
};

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
 * Gives nonces back: the next {@link take} gives them again. Not one that something else was sent at
 * since, or where a send was cut: the node says what became of it.
 */
export const giveBack = (counter: Counter, nonce: number, count = 1): void => {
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
export const dropHole = (counter: Counter, nonce: number): boolean => {
  const { holes } = counter;
  counter.holes = holes.filter((hole) => hole !== nonce);
  return counter.holes.length < holes.length;
};

/** The counter is at least past a nonce, which nothing else is to take. */
export const pass = (counter: Counter, nonce: number): void => {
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

/** Nothing is mined at a nonce, nor above it. If something was, the chain went back. */
export const unmined = (counter: Counter, nonce: number): void => {
  if (nonce >= counter.floor) return;
  counter.floor = nonce;
  doubt(counter);
};

/** Gives back the nonces `from` one on, up to `to`: nothing authorizes there any more. */
export const unauthorized = (counter: Counter, from: number, to: number): void => {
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
  const at = nonceOf(counter, { hash, nonce }) ?? nonce;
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
  const kept = nonceOf(counter, { hash, nonce }) ?? (isLost ? nonce : undefined);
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

/** Takes one nonce among those given back. `false` when a send took it first. */
export const claim = (counter: Counter, nonce: number): boolean => {
  const isHole = dropHole(counter, nonce);
  if (isHole) counter.handed.set(nonce, "nothing");
  return isHole;
};
