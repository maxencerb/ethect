/**
 * The node's count, and what was cut: a send that left, and whose answer nobody had. The two are
 * asked together, since a count means nothing while something may still arrive.
 */
import { Effect } from "effect";
import { ask } from "../../../internal/ask.ts";
import { now } from "../../../internal/now.ts";
import { reworded } from "../../../internal/reworded.ts";
import { getTransactionCount } from "../../../rpc/namespaces/eth/state.ts";
import { type Error, Transport } from "../../../transport/service.ts";
import { isKnown } from "../deliver.ts";
import {
  type Known,
  type Cut,
  type Counter,
  never,
  inDoubt,
  doubt,
  nonceWhere,
  top,
  KEPT,
  isNobodys,
  noncesOf,
  inOrder,
} from "./state.ts";
import { free, mined } from "./free.ts";

/** The node's count of the account with what is pending: the nonce it expects next. */
const countOf = (counter: Counter) => ask(getTransactionCount(counter.account, "pending"));

/** The next nonce of an account the node counts `count` transactions of. */
const after = (counter: Counter, count: number): number => {
  let next = Math.max(count, counter.floor, top(counter));
  for (const nonce of counter.handed.keys()) next = Math.max(next, nonce + 1);
  for (const nonce of counter.taken.keys()) next = Math.max(next, nonce + 1);
  return next;
};

/**
 * How many transactions the node counts as mined, when more are kept than a reorg may take back. A
 * program that waits for none of them never says.
 */
const past = (counter: Counter) =>
  counter.sent.size + counter.cut.length > KEPT
    ? ask(getTransactionCount(counter.account, "latest"))
    : Effect.succeed(0);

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
    const left = cut.at + ARRIVES_IN - (yield* now);
    if (there || left <= 0) return there;
    yield* Effect.sleep(Math.min(left, pause));
  }
});

/**
 * The node's count, and what was cut that the node does not have. It is not asked about what the
 * count is past, nor where something is on its way.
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
  return { count, gone: open.filter((_, index) => !has[index]) };
});

/** What the next nonces are by the node's count. Those of what is `gone` are given back. */
export const by = (counter: Counter, count: number, gone: ReadonlyArray<Cut>) => {
  const cut = counter.cut.filter((each) => !gone.includes(each));
  const next = after({ ...counter, cut }, count);
  const back = noncesOf(gone).filter((at) => isNobodys({ ...counter, cut }, at));
  const known = Math.max(count, counter.floor);
  const holes = inOrder([...counter.holes, ...back]).filter((at) => at >= known);
  return { cut, next, holes };
};

/** Reads the node's count, and what the next nonce is by it. */
export const read = (counter: Counter): Effect.Effect<number, Error, Transport> =>
  Effect.suspend(() => {
    const { doubts } = counter;
    const ask = ++counter.asks;
    const all = Effect.all([asked(counter), past(counter), now], {
      concurrency: "unbounded",
    });
    return Effect.map(all, ([{ count, gone }, past, at]) => {
      // It was asked before what is known already: an answer that is late takes nothing back.
      if (ask < counter.heard) return count;
      counter.heard = ask;
      if (counter.doubts === doubts) counter.counted = { next: count, at };
      // not when it was put in doubt since: `reset` says that the chain was taken back
      if (counter.doubts === doubts) mined(counter, past - 1);
      for (const nonce of counter.sent.keys()) {
        if (nonce < counter.floor - KEPT) counter.sent.delete(nonce);
      }
      // nor does the answer hold while something is on its way there: it may be refused
      const isOpen = ({ nonce }: Cut) => !counter.taken.has(nonce);
      Object.assign(counter, by(counter, count, gone.filter(isOpen)));
      // a doubt raised while the node was being asked is not answered by this count
      counter.answered = Math.max(counter.answered, doubts);
      return count;
    });
  });

/** Reads the node's count when the counter is in doubt. */
export const settle = (counter: Counter): Effect.Effect<void, Error, Transport> =>
  counter.lock(
    Effect.suspend(() => (inDoubt(counter) ? Effect.asVoid(read(counter)) : Effect.void)),
  );

/**
 * The nonce {@link take} would give, without taking it. A counter in doubt
 * asks the node and keeps nothing of the answer: looking changes nothing.
 */
export const peek = (counter: Counter, count = 1): Effect.Effect<number, Error, Transport> =>
  Effect.suspend(() =>
    inDoubt(counter)
      ? Effect.map(asked(counter), ({ count: known, gone }) =>
          free(counter, count, { ...counter, ...by(counter, known, gone) }),
        )
      : Effect.sync(() => free(counter, count)),
  );

/**
 * Forgets what was sent, and leaves a look that hangs. The next nonce is read of the node: its
 * count, whatever it is, unless something is on its way there.
 */
export const reset = (counter: Counter): void => {
  counter.sent.clear();
  counter.cut = [];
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
    const { doubts } = counter;
    const isWaiting = ({ count }: Pick<Known, "count">, nonce: number) =>
      count > 1 && nonce + count > counter.floor;
    const waiting = () =>
      nonceWhere(counter, isWaiting) !== undefined ||
      counter.cut.some((cut) => isWaiting(cut, cut.nonce));
    if (!waiting()) return Effect.succeed(false);
    return Effect.map(ask(getTransactionCount(counter.account, "latest")), (count) => {
      if (counter.doubts === doubts) mined(counter, count - 1);
      return waiting();
    });
  });

/**
 * The nonces given back that an accepted transaction waits behind: a node
 * mines nothing above a nonce that was never sent.
 */
export const gaps = (counter: Counter): Effect.Effect<ReadonlyArray<number>, Error, Transport> =>
  Effect.map(settle(counter), () => counter.holes.filter((hole) => hole < top(counter)));
