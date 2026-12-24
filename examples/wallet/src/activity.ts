import { Effect, Schedule } from "effect";
import { useSyncExternalStore } from "react";
import { Hash, type Hex, Transport, Tx } from "@ethect/core";
import { Wallet } from "@ethect/walletconnect/wallet";

// What the wallet did for each app. It is written before a thing is done, so that a wallet which is
// closed in the middle still knows of it.

export interface Deed {
  readonly id: string;
  readonly at: number;
  /** The app, and what it asked in the words the person said yes to. */
  readonly app: string;
  readonly title: string;
  readonly chainId: number;
  /** `unclear`: nobody can tell what became of it. */
  readonly state: "begun" | "sent" | "done" | "failed" | "unclear";
  readonly hashes: ReadonlyArray<Hash.Hash>;
  readonly why?: string;
}

const PLACE = "wallet.activity";
const KEPT = 50;
const listeners = new Set<() => void>();

let text: string | null = null;
let deeds: ReadonlyArray<Deed> = [];
/** Read from the storage each time: another tab of the wallet writes there too. */
const read = () => {
  const now = localStorage.getItem(PLACE);
  if (now !== text) {
    text = now;
    deeds = JSON.parse(now ?? "[]") as ReadonlyArray<Deed>;
  }
  return deeds;
};
const write = (next: ReadonlyArray<Deed>) => {
  localStorage.setItem(PLACE, JSON.stringify(next.slice(0, KEPT)));
  for (const listener of listeners) listener();
};
const change = (id: string, to: (deed: Deed) => Partial<Deed>) =>
  Effect.sync(() =>
    write(read().map((deed) => (deed.id === id ? { ...deed, ...to(deed) } : deed))),
  );

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener); // the other tabs
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};
export const useActivity = () => useSyncExternalStore(subscribe, read);

const isSent = (id: string) => read().some((deed) => deed.id === id && deed.hashes.length > 0);

/** Follows what was sent until it is in a block, however long the node is away. */
const follow = (id: string) =>
  Effect.gen(function* () {
    const deed = read().find((deed) => deed.id === id);
    if (deed === undefined || deed.hashes.length === 0) return;
    yield* Effect.forEach(deed.hashes, (hash) => Tx.wait(hash)).pipe(
      Effect.retry({
        while: (error) => !Tx.isOutcome(error) && error._tag !== "TxLost",
        schedule: Schedule.spaced("3 seconds"),
      }),
      Effect.matchEffect({
        onSuccess: () => change(id, () => ({ state: "done" })),
        onFailure: ({ _tag, message }) =>
          change(id, () => ({ state: _tag === "TxLost" ? "unclear" : "failed", why: message })),
      }),
      Transport.on(deed.chainId),
    );
  }).pipe(Effect.ignore);

/** Follows again what was on its way when the wallet was closed. */
export const resume = Effect.suspend(() =>
  Effect.forEach(
    read().filter(({ state }) => state === "begun" || state === "sent"),
    ({ id }) => follow(id),
    { concurrency: "unbounded", discard: true },
  ),
);

/** Does what the person said yes to. That is written down first, and each hash before it leaves. */
export const recorded = (request: Wallet.Request, title: string) =>
  Effect.gen(function* () {
    const id = crypto.randomUUID();
    const { chainId, session } = request;
    write([
      { id, chainId, title, at: Date.now(), app: session.app.name, state: "begun", hashes: [] },
      ...read(),
    ]);

    const broadcast = yield* Tx.Broadcast;
    const send = (raw: Hex.Hex) =>
      Effect.gen(function* () {
        const hash = yield* Effect.orDie(Hash.keccak256Hex(raw));
        // The same bytes are sent again to a node that did not answer.
        yield* change(id, ({ hashes }) => ({ hashes: [...new Set([...hashes, hash])] }));
        return yield* broadcast.send(raw);
      });

    return yield* Wallet.handle(request).pipe(
      Effect.provideService(Tx.Broadcast, { send }),
      Effect.tap(() => change(id, () => ({ state: isSent(id) ? "sent" : "done" }))),
      Effect.tapError(({ message }) =>
        change(id, () => ({ state: isSent(id) ? "sent" : "failed", why: message })),
      ),
      // The app has its answer once it is sent, and the next question does not wait for the block.
      Effect.ensuring(Effect.forkDetach(follow(id))),
    );
  });
