/**
 * What is on its way: a send has its turn at its nonces, and leaves there what was accepted, or cut.
 */
import { Effect, Exit, Option, Predicate } from "effect";
import type { TransportError } from "../../../errors/TransportError.ts";
import { turns } from "../../../internal/alive.ts";
import { now } from "../../../internal/now.ts";
import type * as Hash from "../../../primitives/Hash.ts";
import * as Refusals from "../../refusals.ts";
import {
  type Known,
  type Sent,
  type Kept,
  type Counter,
  doubt,
  authorOf,
  KEPT,
  cutAt,
  isCut,
  isUsed,
  isAwaited,
  isNobodys,
  noncesOf,
  span,
  once,
  knownAt,
} from "./state.ts";
import { giveBack, isUnsent, dropHole, pass, mined, unmined, unauthorized } from "./free.ts";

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
  { turns: at }: Counter,
  nonces: ReadonlyArray<number>,
  send: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      nonces.map((nonce) => {
        const here = at.get(nonce) ?? { turn: turns(1), asked: 0 };
        at.set(nonce, here);
        here.asked++;
        return { nonce, here };
      }),
    ),
    (all) => all.reduce((send, { here }) => here.turn(send), send),
    (all) =>
      Effect.sync(() => {
        for (const { nonce, here } of all) if (--here.asked === 0) at.delete(nonce);
      }),
  );

/**
 * Signs something and hands it over. It says what it signed just before that leaves, and whether the
 * program has its pending even when it is cut.
 */
export type Sending<A extends Sent, E, R> = (
  leaves: (signed: Sent, isGiven?: boolean) => void,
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
        const going = {
          floor: nonce,
          holes,
          theirs,
          signed: undefined as Sent | undefined,
          isGiven: false,
        };
        counter.going.add(going);
        return going;
      }),
      (going): Effect.Effect<A | undefined, E, R> =>
        going === undefined
          ? Effect.undefined
          : sending((signed, isGiven = false) => {
              going.signed = signed;
              going.isGiven = isGiven;
            }),
      (going, exit) =>
        Effect.map(now, (now) => {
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
            const { hash } = signed;
            const content = going.isGiven ? signed.content : undefined;
            const cut = hash === undefined ? [] : [{ hash, content, count }];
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
  counter.widest = Math.max(counter.widest, count);
  for (const at of span(nonce, count)) pass(counter, at);
  // it takes the place of one that authorized more: nothing uses the nonces after its own
  unauthorized(counter, nonce + count, nonce + had);
  for (const at of noncesOf(over)) giveBack(counter, at);
  // What is over is forgotten when the count is read: now and then, for a program that asks
  // nothing.
  if (counter.sent.size % (2 * KEPT) === 0) doubt(counter);
};
