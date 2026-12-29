/**
 * What programs wait for at each wallet: what `Connection.waiting` says of the connected one.
 *
 * ```text
 * a transaction, a batch              "Send"
 * a message, typed data               "Sign"
 * another chain                       "Switch"
 * a token to show                     "Watch"
 *
 * from the moment the wallet is asked, and not while a request waits for its turn
 * until it answers, or until whoever asked is gone
 * ```
 *
 * It is not what the wallet still shows, which `chain.ts` keeps for itself: a request that was given up
 * is there, and not here. Nothing here holds a request back.
 */
import { Effect, Queue, Stream } from "effect";
import type * as Eip1193 from "../../transport/Eip1193.ts";

/** A request that a program waits for. */
export interface Asked {
  readonly id: number;
  readonly for: "Sign" | "Send" | "Switch" | "Watch";
}

interface Waits {
  /** In the order they were asked. */
  readonly asked: Set<Asked>;
  /** Told each time `asked` changes. */
  readonly heard: Set<() => void>;
}

const wallets = new WeakMap<Eip1193.Provider, Waits>();

const waitsAt = (provider: Eip1193.Provider): Waits => {
  const known = wallets.get(provider);
  if (known !== undefined) return known;
  const waits: Waits = { asked: new Set(), heard: new Set() };
  wallets.set(provider, waits);
  return waits;
};

let count = 0;

/** A number for a request. One that is asked later has a higher one, whichever wallet it is for. */
export const nextId = (): number => ++count;

/** Asks a wallet something its user sees, noted for as long as whoever asks waits for the answer. */
export const noted =
  (provider: Eip1193.Provider, what: Asked["for"]) =>
  <A, E, R>(request: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      const { asked, heard } = waitsAt(provider);
      const one: Asked = { id: nextId(), for: what };
      const tell = () => heard.forEach((say) => say());
      return Effect.acquireUseRelease(
        Effect.sync(() => {
          asked.add(one);
          tell();
        }),
        () => request,
        () =>
          Effect.sync(() => {
            asked.delete(one);
            tell();
          }),
      );
    });

/** What a wallet was asked last of what programs wait for: now, and each time that changes. */
export const last = (provider: Eip1193.Provider): Stream.Stream<Asked | undefined> =>
  Stream.callback((queue) => {
    const { asked, heard } = waitsAt(provider);
    const say = () => void Queue.offerUnsafe(queue, [...asked].at(-1));
    return Effect.acquireRelease(
      Effect.sync(() => {
        heard.add(say);
        say();
      }),
      () => Effect.sync(() => heard.delete(say)),
    );
  });
