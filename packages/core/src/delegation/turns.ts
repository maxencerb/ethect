/**
 * Who may send for an account that runs batches. A batch reads what the account runs, then goes out.
 * What gives the account other code before it is mined would have it call an account that runs
 * nothing: it says "success", and none of its calls ran.
 *
 * ```text
 * who goes out                   a batch, beside other batches
 *                                what changes the code, alone: after the batches before it, and
 *                                before those after it
 * where                          what changes the code goes above all that waits. At a nonce that is
 *                                set below a batch that waits, it is refused
 * what the account runs          the last change that went out from here says it, before a node does:
 *                                a node may be behind
 * ```
 *
 * It is shared by all the signers of a key that batch on a transport, as their nonces are. What a
 * signer that does not batch, or another program, sends with the same key is not seen here.
 */
import { Effect, Exit, Option, Semaphore } from "effect";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import * as Counter from "../signer/local/counter.ts";
import { TxPartial, TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";

/** More batches than are ever on their way at once. */
const ALL = 2 ** 30;

/** A transaction that needs or changes the code of the account. */
interface Placed {
  readonly nonce: number;
  /** What it does, as the counter keeps it. The hash of one that was cut. */
  readonly id: Hash.Hash;
  /** The contract the account runs in it. */
  readonly delegate: Address.Address;
}

interface Turn {
  /** Passed by all, in the order they come: a change is not overtaken by the batches after it. */
  readonly door: Semaphore.Semaphore;
  readonly room: Semaphore.Semaphore;
  /** The last change of the code, by its nonce. */
  last: Placed | undefined;
  /** The batches that went out, by nonce, until something else is there. */
  readonly batches: Map<number, Placed>;
}

const turns = new WeakMap<Counter.Counter, Turn>();

const of = (counter: Counter.Counter): Turn => {
  const turn = turns.get(counter) ?? {
    door: Semaphore.makeUnsafe(1),
    room: Semaphore.makeUnsafe(ALL),
    last: undefined,
    batches: new Map(),
  };
  turns.set(counter, turn);
  return turn;
};

/** Whether the node may still have it at its nonce. */
const isThere = (counter: Counter.Counter, { nonce, id }: Placed): boolean =>
  Counter.allAt(counter, nonce).some(({ hash, content }) => hash === id || content === id);

/** The contract the account runs once all that went out is mined, when this signer changed it. */
export const last = (counter: Counter.Counter): Address.Address | undefined => {
  const { last } = of(counter);
  return last !== undefined && (last.nonce < counter.floor || isThere(counter, last))
    ? last.delegate
    : undefined;
};

/** The batches that are not known to be mined, and that run another contract than `delegate`. */
const others = (counter: Counter.Counter, delegate: Address.Address): ReadonlyArray<Placed> => {
  const { batches } = of(counter);
  for (const [nonce, batch] of batches) if (!isThere(counter, batch)) batches.delete(nonce);
  return [...batches.values()].filter(
    (batch) => batch.nonce >= counter.floor && batch.delegate !== delegate,
  );
};

type Sending<E, R> = Effect.Effect<Tx.Pending, E, R>;

/** What a send does to the code of the account: `takes` it, or runs what it has. */
interface Sent {
  readonly delegate: Address.Address;
  /** Which of its transactions. */
  readonly index: number;
  readonly takes: boolean;
}

/** Sends, and says where it went. One that left and was cut before the answer may be there too. */
const watched = <E, R>(
  counter: Counter.Counter,
  { delegate, index, takes }: Sent,
  sending: Sending<E, R>,
  went: (placed: Placed) => void,
): Sending<E, R> =>
  Effect.suspend(() => {
    const { cut } = counter;
    return Effect.onExit(sending, (exit) =>
      Effect.sync(() => {
        const error = Option.getOrUndefined(Exit.findErrorOption(exit));
        const partial = error instanceof TxPartial ? error.sent : undefined;
        const sent = Exit.isSuccess(exit) ? exit.value : partial;
        const [nonce, id] =
          sent?._tag === "Transactions" ? [sent.nonces?.[index], sent.contents?.[index]] : [];
        if (nonce !== undefined && id !== undefined) return went({ nonce, id, delegate });
        // an authorization of the account takes a nonce of its own
        const left = counter.cut.find((each) => !cut.includes(each) && each.count > 1 === takes);
        if (left !== undefined) went({ nonce: left.nonce, id: left.hash, delegate });
      }),
    );
  });

/** Keeps the last change of the code: one that went below another is not it. */
const changed = (counter: Counter.Counter, placed: Placed): void => {
  const turn = of(counter);
  if (last(counter) === undefined || placed.nonce >= turn.last!.nonce) turn.last = placed;
};

/** What the account takes, and where: the transaction at `index`, at a nonce that may be set. */
export interface Change {
  readonly delegate: Address.Address;
  readonly index: number;
  readonly nonce: number | undefined;
}

/** Refuses other code at a nonce below a batch that waits: the batch would run nothing. */
const allowed = (
  counter: Counter.Counter,
  { delegate, nonce }: Change,
): Effect.Effect<void, TxUnsupported> => {
  const behind =
    nonce === undefined
      ? undefined
      : others(counter, delegate).find((batch) => batch.nonce > nonce);
  return behind === undefined
    ? Effect.void
    : Effect.fail(
        new TxUnsupported({
          reason: { _tag: "Signing" },
          message: `The account would delegate to ${delegate} at the nonce ${nonce}, below a batch that waits at the nonce ${behind.nonce} and runs through ${behind.delegate}: the batch would succeed and run nothing. Leave the nonce out, and the change goes after it`,
        }),
      );
};

/**
 * Sends what has the account take other code: no batch is between its look and its way out, and it
 * goes above all that waits, not at nonces that were given back.
 */
export const changing = <E, R>(
  counter: Counter.Counter,
  change: Change,
  sending: Sending<E, R>,
): Sending<E | TxUnsupported, R> =>
  Effect.suspend(() => {
    const { door, room } = of(counter);
    const above = Effect.acquireUseRelease(
      Effect.sync(() => counter.rising++),
      () => sending,
      () => Effect.sync(() => counter.rising--),
    );
    const alone = Effect.andThen(
      Effect.suspend(() => allowed(counter, change)),
      watched(counter, { ...change, takes: true }, above, (placed) => changed(counter, placed)),
    );
    return door.withPermit(room.withPermits(ALL)(alone));
  });

/** Runs a batch from its look on: nothing changes the code of the account until it is out. */
export const running = <A, E, R>(
  counter: Counter.Counter,
  batch: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    const { door, room } = of(counter);
    return Effect.andThen(door.withPermit(Effect.void), room.withPermit(batch));
  });

/** Sends a batch, in {@link running} or {@link changing}, and keeps where it waits. */
export const batched = <E, R>(
  counter: Counter.Counter,
  sent: Omit<Sent, "index">,
  sending: Sending<E, R>,
): Sending<E, R> =>
  watched(counter, { ...sent, index: 0 }, sending, (placed) => {
    of(counter).batches.set(placed.nonce, placed);
    if (sent.takes) changed(counter, placed);
  });
