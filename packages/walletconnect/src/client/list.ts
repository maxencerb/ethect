/**
 * A list of wallets over the sessions of WalletConnect, which can be given more of them. Each wallet
 * is an entry of its own: see `entry.ts`.
 */
import { Effect, type Scope, Semaphore, Stream, SubscriptionRef } from "effect";
import type * as Wallets from "@ethect/core/Wallets";
import type { App } from "./app.ts";
import * as Entry from "./entry.ts";
import { type Session, WalletConnect } from "./service.ts";

/** A wallet to list, and its app: none for the one that speaks for the sessions of no app. */
export type Listed = readonly [face: Entry.Face, app?: App];

/** An app of a phone, as a wallet to list. */
export const phone = (app: App): Listed => {
  const { link: _link, ...face } = app;
  return [{ ...face, kind: "phone" }, app];
};

export interface List extends Pick<Wallets.Wallets["Service"], "get" | "changes"> {
  /** Adds the wallets whose `id` the list does not have yet, after the others. */
  readonly add: (those: ReadonlyArray<Listed>) => Effect.Effect<void>;
}

export const make: Effect.Effect<List, never, WalletConnect | Scope.Scope> = Effect.gen(
  function* () {
    const service = yield* WalletConnect;
    const context = yield* Effect.context<never>();
    const scope = yield* Effect.scope;
    const entries = new Map<string, Entry.Entry>();
    /** Each wallet as it is shown now, by its `id`, in the order of the list. */
    const shown = new Map<string, Wallets.Wallet>();
    const list = yield* SubscriptionRef.make<ReadonlyArray<Wallets.Wallet>>([]);
    const told = SubscriptionRef.update(list, () => [...shown.values()]);
    const show = (wallet: Wallets.Wallet) =>
      Effect.suspend(() => {
        shown.set(wallet.id, wallet);
        return told;
      });
    // Whoever reads a directory adds the wallets with a session, and another one may add them at the
    // same time: a second entry would take the place of one that a page has.
    const adding = yield* Semaphore.make(1);
    let sessions: ReadonlyArray<Session> = [];
    // Followed here, and not asked of the store by whoever reads the list: a store that is slow
    // keeps no other wallet of the page waiting.
    yield* Effect.forkScoped(
      Stream.runForEach(service.changes, (now) => {
        sessions = now;
        return Effect.forEach(entries.values(), ({ pick }) => pick(now), { discard: true });
      }),
      { startImmediately: true },
    );
    return {
      get: SubscriptionRef.get(list),
      changes: SubscriptionRef.changes(list),
      add: Effect.fnUntraced(
        function* (those) {
          const added: Array<Entry.Entry> = [];
          for (const [face, app] of those) {
            if (entries.has(face.id)) continue;
            const entry = yield* Entry.make(face, app, { service, context, scope, show });
            entries.set(face.id, entry);
            shown.set(face.id, entry.wallet);
            added.push(entry);
          }
          if (added.length === 0) return;
          yield* told;
          yield* Effect.forEach(added, ({ pick }) => pick(sessions), { discard: true });
          // a wallet that is known is not added again: one that was not told of would never be
        },
        Semaphore.withPermit(adding),
        Effect.uninterruptible,
      ),
    };
  },
);
