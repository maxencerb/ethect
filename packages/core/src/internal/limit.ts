/**
 * What a time limit has to know once it is over: whether something may have left. The verbs of `Tx`
 * give it (`tx/limited.ts`), and a signer says into it what is about to leave, just before it does.
 *
 * ```text
 * a signer of this library   it is asked directly, and says itself what leaves
 *   a wallet is asked        "unnamed", or the handle of the id that was chosen here
 *   bytes go to a node       the pending, with the nonce it takes
 *   it was refused           "nothing", or what went out before
 * a signer of a program      "unnamed" from the moment it is asked, whatever it does: nothing takes
 *                            that back
 *   it asks one of these     what leaves for the very same calls is their name, once it is all of
 *                            them. What leaves for other calls is not theirs, and is not heard
 * ```
 *
 * A send inside a send is not heard either: one in an `onSigned`, or in the signer of a program.
 *
 * With no limit nobody listens, and nothing is kept. `Tx.sendOnce` always listens: it writes what a
 * signer names under its key before that leaves, so that a program that stops finds it again. It hears
 * what a wallet answered too: the prompt stays open when nobody waits for it any more.
 */
import { Clock, Context, Duration, Effect, type Exit } from "effect";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { Sender } from "../signer/service.ts";
import { Deadline } from "../transport/deadline.ts";
import type * as Tx from "../tx/Tx.ts";

/** What may have left: nothing, something that has no name here, or what can be waited for. */
export type Left = "nothing" | "unnamed" | Tx.Pending;

/** What a signer is asked, as far as a limit reads it. */
interface Request {
  readonly calls?: ReadonlyArray<unknown>;
  /** Of a `replace`. */
  readonly call?: unknown;
  readonly atomic?: boolean;
}

/** What a wallet that was asked to send answers in the place of what it sent. */
interface Refusal {
  readonly _tag: string;
}

export interface Listener {
  /** Whether the time is over. */
  readonly isOver: () => boolean;
  /** Takes what is about to leave. `false` once the time is over: it must not leave any more. */
  readonly leaves: (left: Left) => boolean;
  /** Takes the receipts of what is waited for, as far as it is in a block. */
  readonly mined: (receipts: ReadonlyArray<Receipt.Receipt>) => void;
  /** Writes what is about to leave, before it does. Only `Tx.sendOnce` has it. */
  readonly keeps?: ((left: Left) => Effect.Effect<void>) | undefined;
  /** Hears what a wallet answered, also once the time is over. Only `Tx.sendOnce` has it. */
  readonly hears?: ((answer: Exit.Exit<Tx.Pending, Refusal>) => Effect.Effect<unknown>) | undefined;
  /**
   * Said once a signer of this library refused, to a signer of a program that asked it: that one may
   * go on and pay in another way. Only `Tx.sendOnce` has it.
   */
  readonly goesOn?: Effect.Effect<void> | undefined;
  /** Who listens to a signer of this library that is asked for this. */
  readonly within: (request: Request) => Listener;
}

export const Limit: Context.Reference<Listener | undefined> = Context.Reference<
  Listener | undefined
>("@ethect/core/Tx/Limit", { defaultValue: () => undefined });

/** Says what is about to leave. Once the time is over it goes no further: nothing leaves. */
export const leaves = (left: Left): Effect.Effect<void> =>
  Effect.flatMap(Limit, (limit) => {
    if (limit === undefined) return Effect.void;
    // the limit is asked last: the time may be over while it is written, and then it does not leave
    const goes = Effect.suspend(() => (limit.leaves(left) ? Effect.void : Effect.interrupt));
    return limit.keeps === undefined ? goes : Effect.andThen(limit.keeps(left), goes);
  });

/** Says what a wallet answered, in time or not: `signer/wallet/chain.ts` waits for it either way. */
export const answered = <A extends Tx.Pending, E extends Refusal, R>(
  request: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.flatMap(Limit, (limit) => (limit?.hears ? Effect.onExit(request, limit.hears) : request));

/** Says which receipts a wait has so far. */
export const mined = (
  receipts: () => ReadonlyArray<Receipt.Receipt>,
): Effect.Effect<void, never, never> =>
  Effect.map(Limit, (limit) => {
    if (limit !== undefined) limit.mined(receipts());
  });

/** Listens to nothing. It still says when the time is over: nothing leaves after that. */
export const muted = ({ isOver }: Pick<Listener, "isOver">): Listener => {
  const listener: Listener = {
    isOver,
    leaves: (left) => left === "nothing" || !isOver(),
    mined: () => {},
    within: () => listener,
  };
  return listener;
};

/** Listens to what a signer of a program has sent through one of these, for the calls it was given. */
const naming = (limit: Listener, { atomic, calls = [] }: Request): Listener => ({
  ...muted(limit),
  // one that was refused says nothing of what the program does next
  keeps: limit.keeps && ((left) => limit.keeps!(left === "nothing" ? "unnamed" : left)),
  goesOn: limit.keeps?.("unnamed"),
  leaves: (left) => {
    // a part of a list would be taken for all of it
    const isAll =
      left !== "nothing" &&
      (left === "unnamed" ||
        left._tag === "Handle" ||
        atomic === true ||
        left.hashes.length >= calls.length);
    const isInTime = limit.leaves(isAll ? left : "unnamed");
    return left === "nothing" || isInTime;
  },
});

/** The functions of the signers of this library, which say themselves what leaves. */
const ours = /* @__PURE__ */ new WeakSet<object>();

/** Whether a signer has the `submit` of this library, as it made it. */
export const isOurs = ({ submit }: Pick<Sender["Service"], "submit">): boolean => ours.has(submit);

/** A `submit` or a `replace` of this library: it is known as one, and listened to when it is asked. */
export const own = <Q extends Request, A, E, R>(
  ask: (request: Q) => Effect.Effect<A, E, R>,
): ((request: Q) => Effect.Effect<A, E, R>) => {
  const known = (request: Q) =>
    Effect.flatMap(Limit, (limit) => {
      if (limit === undefined) return ask(request);
      const listener = limit.within(request);
      const asked = Effect.provideService(ask(request), Limit, listener);
      const { goesOn } = listener;
      return goesOn === undefined ? asked : Effect.tapError(asked, () => goesOn);
    });
  ours.add(known);
  return known;
};

/**
 * Asks a signer, whoever wrote it. One of a program may send before, after or beside what it is
 * asked, so that nobody can say later that nothing left.
 */
export const asking = <V extends "submit" | "replace">(
  signer: Pick<Sender["Service"], V>,
  verb: V,
  request: Parameters<Sender["Service"][V]>[0],
): ReturnType<Sender["Service"][V]> =>
  Effect.flatMap(Limit, (limit) => {
    const { calls, call }: Request = request;
    // on the signer itself: one of a program may be a class
    const ask = (): Effect.Effect<any, any, any> => signer[verb](request as never);
    if (limit === undefined) return ask();
    const isKnown = ours.has(signer[verb]);
    const silent = muted(limit);
    const listener: Listener = isKnown
      ? { ...limit, within: (asked) => (asked === request ? limit : silent) }
      : {
          ...silent,
          within: (asked) =>
            (asked.calls ?? asked.call) === (calls ?? call) ? naming(limit, request) : silent,
        };
    const asked = Effect.provideService(ask(), Limit, listener);
    return isKnown ? asked : Effect.andThen(leaves("unnamed"), asked);
  }) as never;

/**
 * For a signer that sends through another one: what that one says leaves is `named` as its own. What
 * its wallet answers is of another payment, and is not heard.
 */
export const relaying =
  (named: (left: "unnamed" | Tx.Pending) => Left) =>
  <A, E, R>(sending: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.updateService(sending, Limit, (limit): Listener | undefined => {
      const renamed = (left: Left) => (left === "nothing" ? left : named(left));
      const keeps = limit?.keeps;
      return (
        limit && {
          ...limit,
          leaves: (left) => limit.leaves(renamed(left)),
          keeps: keeps && ((left) => keeps(renamed(left))),
          hears: undefined,
        }
      );
    });

/**
 * Gives a person this long to answer, then does what `over` says. A wallet that has a place for it is
 * told when nobody waits any more. It is for what only signs: nothing leaves, so nobody listens.
 */
export const answeredWithin =
  <B, E2, R2>(duration: Duration.Duration, over: () => Effect.Effect<B, E2, R2>) =>
  <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A | B, E | E2, R | R2> =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      work.pipe(
        Effect.updateService(Deadline, (outer) =>
          Math.min(outer ?? Number.POSITIVE_INFINITY, now + Duration.toMillis(duration)),
        ),
        Effect.timeoutOrElse({ duration, orElse: over }),
      ),
    );
