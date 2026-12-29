/**
 * The connection of an app: one state, and the wallet behind it.
 *
 * ```text
 * connect(wallet)         state → connecting
 *                         its own `disconnect`, `forget` or `cancel` that still runs, from an
 *                         earlier click, is waited for
 *                         the wallet's provider, eth_requestAccounts or the `accounts` request
 *                         it is given, eth_chainId, for 10 seconds. An account change meanwhile is heard
 *                           accounts → connected. Its events are listened to. The wallet before is
 *                             let go, and its own `disconnect` runs, and not its `forget`: nobody
 *                             waits for it
 *                           a refusal, a failure, no account → the state it had
 *                         a second connect while one runs: the first is interrupted
 *                         interrupted before the wallet gave its accounts: its own `cancel`
 *
 * prompt(wallet, asks)    what the connected wallet is asked next, as a part of connecting it
 *                         a connect, a disconnect, or whoever waits goes: interrupted, its own `cancel`
 *
 * waiting                 see `waiting.ts`
 *
 * cancel                  the wallet being asked is interrupted, as above
 *
 * accountsChanged(list)   the accounts. An empty list → disconnected
 * chainChanged(id)        the chain. After an answer that no event has said yet, one that says
 *                         another chain may be late: eth_chainId tells
 * a signature             the chain its signer was told by the wallet, before and after a switch
 * disconnect              eth_accounts: the wallet lost its chains, which may be for a moment
 *                           accounts → the accounts. None, or a failure → disconnected
 *
 * switchChain(chain)      nothing while the wallet shows a payment, or typed data, for another chain:
 *                         see `signer/wallet/chain.ts`. Then the wallet is asked, and where it is after.
 *                         A payment for another chain is refused until it answers
 *
 * reconnect               see `reconnect.ts`
 *
 * another page            the wallet is let go, and ends nothing. As a page that opens, `reconnect` included
 * changed what is stored
 *
 * disconnect              the wallet is let go, state → disconnected, `left`
 *                         the own `disconnect` and `forget` of the connected wallet, of the one
 *                         that was being asked, and of those that were remembered, one that did
 *                         not answer at this visit included
 * ```
 */
import {
  Array as Arr,
  type Duration,
  Effect,
  Exit,
  Fiber,
  FiberHandle,
  Layer,
  Option,
  Schema,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import type * as Chain from "../../chain/Chain.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import { SignerError } from "../../signer/errors.ts";
import * as Chains from "../../signer/wallet/chain.ts";
import { listen } from "../../signer/wallet/link.ts";
import { nextId, noted } from "../../signer/wallet/waiting.ts";
import { type Wallet as Listed, Wallets } from "../service.ts";
import { type Asking, type Kept, leaving, type Open, settle, shown } from "./kept.ts";
import { make as reconnecting } from "./reconnect.ts";
import { beingAsked, Connection, noWallet } from "./service.ts";
import {
  type Connected,
  type Disconnected,
  disconnected,
  type Reconnecting,
  restored,
  type State,
} from "./state.ts";
import {
  accountsOf,
  type Answer,
  answer,
  type Asks,
  over,
  soonChainId,
  switchTo,
} from "./wallet.ts";
import { waiting } from "./waiting.ts";

/**
 * How long a wallet that a user just approved has to say its chain. It shows nothing for it, and
 * the answer may come from a phone.
 */
const ANSWERS = "10 seconds";

// `chainChanged` carries what the request of the chain answers.
const chainOf = Schema.decodeUnknownOption(Wallet.chainId.result);

/** What a page starts from, and how long it waits for the wallet of the last visit. */
export interface Options {
  /** What storage held: `fromCookie` or `fromJson` reads it. Default: disconnected. */
  readonly initial?: State;
  /**
   * How long `reconnect` waits for a wallet to show up, then for its answer. Default 2 seconds.
   */
  readonly reconnectTimeout?: Duration.Input;
}

/** A storage that other pages write as well. */
export interface Storage {
  /** Whether it still names this wallet as the connected one. */
  readonly names: (wallet: string) => boolean;
  /** What another page left there, each time this one is to start again from it. */
  readonly changed: Stream.Stream<Disconnected | Reconnecting>;
}

/**
 * Layer: the connection of an app. `initial` is what storage held: a cookie on a server, the same
 * cookie on the client.
 */
export const layer = (options: Options = {}): Layer.Layer<Connection, never, Wallets> =>
  sharing(options);

/** The connection of an app, over a storage it shares with other pages. */
export const sharing = (
  options: Options,
  storage: Storage = { names: () => true, changed: Stream.empty },
): Layer.Layer<Connection, never, Wallets> =>
  Layer.effect(Connection)(
    Effect.gen(function* () {
      const wallets = yield* Wallets;
      const scope = yield* Effect.scope;
      // For what an event of the wallet starts: with the clock and the loggers of the app.
      const run = Effect.runForkWith(yield* Effect.context<never>());
      const kept = yield* SubscriptionRef.make<Kept>({
        settled: restored(options.initial ?? disconnected),
      });
      const change = (to: (now: Kept) => Kept) => SubscriptionRef.update(kept, to);
      const get = Effect.map(SubscriptionRef.get(kept), shown);

      /** The wallets that may keep something open for the app, by id, and how each is found. */
      const holders = ({ asking, session, settled, unanswered }: Kept) => {
        const found = new Map<string, Effect.Effect<Listed | undefined>>();
        // One that was stored may have it open without having been confirmed, or asked, here.
        const stored = [unanswered];
        if (settled._tag !== "Connected") stored.push(settled.asked);
        if (settled._tag === "Reconnecting") stored.push(settled.wallet);
        for (const wanted of stored) {
          if (wanted === undefined) continue;
          found.set(
            wanted,
            Effect.map(wallets.get, (list) => list.find(({ id }) => id === wanted)),
          );
        }
        // One that is being asked may have opened it just before.
        for (const holder of [asking, session]) {
          if (holder !== undefined) found.set(holder.wallet.id, Effect.succeed(holder.wallet));
        }
        return found;
      };

      // --- the connected wallet -------------------------------------------------

      /**
       * The wallet of a session says something of itself. It is heard while it is the connected
       * one.
       */
      const says = (session: Open, to: (connected: Connected) => Connected) =>
        change((now) =>
          now.session === session && now.settled._tag === "Connected"
            ? { ...now, settled: to(now.settled) }
            : now,
        );

      /**
       * The wallet of a session answered which chain it is on. A wallet answers in order, so of
       * two switches at once the last answer is where it is.
       */
      const answered = (session: Open, chainId: number) =>
        change((now) =>
          now.session === session &&
          now.settled._tag === "Connected" &&
          now.settled.chainId !== chainId
            ? { ...now, settled: { ...now.settled, chainId }, unsaid: (now.unsaid ?? 0) + 1 }
            : now,
        );

      /**
       * The wallet of a session says its chain changed. MetaMask says it up to a second after it
       * answered, and says nothing of a chain it left at once. So while an answer waits for its
       * event, one that says another chain is either late or the user's doing: the wallet is asked,
       * for as long as it is the connected one. With no answer in 3 seconds, the event is believed.
       */
      const moved = Effect.fnUntraced(function* (session: Open, chainId: number) {
        const before = yield* SubscriptionRef.modify(kept, (now): [number | undefined, Kept] => {
          if (now.session !== session || now.settled._tag !== "Connected") {
            return [undefined, now];
          }
          const { settled, unsaid = 0 } = now;
          const left = Math.max(0, unsaid - 1);
          return unsaid > 0 && settled.chainId !== chainId
            ? [settled.chainId, { ...now, unsaid: left }]
            : [undefined, { ...now, settled: { ...settled, chainId }, unsaid: left }];
        });
        if (before === undefined) return;
        const asked = Effect.orElseSucceed(
          over(session.provider)(soonChainId("3 seconds")),
          () => chainId,
        );
        const settle = (is: number) =>
          change((now) =>
            // Unless the wallet said something else meanwhile.
            now.session === session &&
            now.settled._tag === "Connected" &&
            now.settled.chainId === before
              ? {
                  ...now,
                  settled: { ...now.settled, chainId: is },
                  // The event was the last one: those that did not come never will.
                  unsaid: is === chainId ? 0 : (now.unsaid ?? 0),
                }
              : now,
          );
        yield* Effect.flatMap(asked, settle).pipe(
          Effect.forkIn(session.scope, { startImmediately: true }),
        );
      });

      /**
       * The wallet of a session has no account any more. Its user may have locked it: the connection
       * is over, and is there again once the wallet says that it has one.
       */
      const leave: (session: Open) => Effect.Effect<void> = Effect.fnUntraced(function* (session) {
        const { wallet } = session;
        const left = yield* SubscriptionRef.modify(kept, (now): [boolean, Kept] =>
          now.session === session
            ? [true, { settled: disconnected, asking: now.asking, unanswered: wallet.id }]
            : [false, now],
        );
        yield* Scope.close(session.scope, Exit.void);
        if (left) yield* reconnection.lost(disconnected, wallet);
      });

      /** The accounts of a session's wallet, or that it has none left. */
      const holds = (session: Open) => (accounts: ReadonlyArray<Address.Address>) =>
        Arr.isReadonlyArrayNonEmpty(accounts)
          ? says(session, (connected) => ({ ...connected, accounts }))
          : leave(session);

      /**
       * The wallet says it lost its chains. That is not the user taking their accounts away,
       * and it may last a moment: the wallet is asked, and is gone only if it gives none.
       */
      const lost = (session: Open) =>
        over(session.provider)(Wallet.accounts()).pipe(
          Effect.matchEffect({ onFailure: () => leave(session), onSuccess: holds(session) }),
        );

      // Called by the wallet, outside of any fiber. What it says of its accounts and its chain
      // has changed the state when the listener returns, unless the wallet has to be asked. A
      // payload that does not read says nothing.
      const hear = (session: Open) =>
        listen(session.provider, {
          accountsChanged: (payload) =>
            void run(
              Option.match(accountsOf(payload), {
                onNone: () => Effect.void,
                onSome: holds(session),
              }),
            ),
          chainChanged: (payload) =>
            void run(
              Option.match(chainOf(payload), {
                onNone: () => Effect.void,
                onSome: (chainId) => moved(session, chainId),
              }),
            ),
          // It lasts as long as the layer, not as the wallet: closing the session is its to do.
          disconnect: () => void run(Effect.forkIn(lost(session), scope)),
        });

      /**
       * Connects a wallet that gave its accounts, in place of the one before, and says whether
       * it did: not when `from` gives nothing, since what asked for it was overtaken. The wallet
       * before ends what it keeps open for the app: there is one connection at a time.
       */
      const open = Effect.fnUntraced(function* (
        wallet: Listed,
        { provider, connected, last }: Answer,
        from: (now: Kept) => Kept | undefined,
      ) {
        const session: Open = {
          wallet,
          provider,
          scope: yield* Scope.fork(scope),
          answered: (chainId) => answered(session, chainId),
        };
        yield* Scope.provide(hear(session), session.scope);
        const before = yield* SubscriptionRef.modify(kept, (now) => {
          const base = from(now);
          return base === undefined
            ? [undefined, now]
            : [now, { ...base, settled: connected, session, unsaid: 0, unanswered: undefined }];
        });
        if (before === undefined) {
          yield* Scope.close(session.scope, Exit.void);
          return false;
        }
        if (before.session !== undefined) yield* Scope.close(before.session.scope, Exit.void);
        const others = holders({ ...before, asking: undefined });
        others.delete(wallet.id);
        // Two entries of the list may speak for one wallet, which was just connected.
        if (before.session?.provider === provider) others.delete(before.session.wallet.id);
        yield* Effect.forEach(others, ([id, found]) => end("replaced", id, found), {
          discard: true,
        });
        // Said since it answered, and before this session listened.
        const accounts = last();
        if (accounts !== connected.accounts) yield* holds(session)(accounts);
        return true;
      }, Effect.uninterruptible);

      // --- connect ----------------------------------------------------------------

      /** The wallet being asked. A new one takes its place: one prompt is waited for at a time. */
      const attempts = yield* FiberHandle.make<unknown, unknown>();

      /** The last attempt at each wallet, by id, until it is over. */
      const latest = new Map<string, Fiber.Fiber<unknown, unknown>>();

      /**
       * What a wallet is ending, by id: what it shows, or what it keeps open, since another one
       * took its place or since its user left.
       */
      type Ending = "cancelled" | "replaced" | "left";
      const endings = new Map<
        string,
        { readonly what: Ending; readonly fiber: Fiber.Fiber<void> }
      >();

      /**
       * Has a wallet end something, once it is done with what it was ending. It is the layer's to
       * do: whoever asked may give up waiting, as a component that goes.
       */
      const ending = (
        id: string,
        what: Ending,
        work: Effect.Effect<void>,
      ): Effect.Effect<Fiber.Fiber<void>> =>
        Effect.suspend(() => {
          const message =
            what === "cancelled"
              ? `The wallet ${id} did not give up its prompt`
              : `The wallet ${id} did not end its connection`;
          return ended(id).pipe(
            Effect.andThen(work),
            Effect.ignoreCause({ log: "Warn", message }),
            Effect.forkIn(scope),
            Effect.tap((fiber) =>
              Effect.sync(() => {
                endings.set(id, { what, fiber });
                fiber.addObserver(() => {
                  if (endings.get(id)?.fiber === fiber) endings.delete(id);
                });
              }),
            ),
          );
        });

      /** Waits for what a wallet is ending when this is called, and for nothing it ends later. */
      const ended = (id: string): Effect.Effect<unknown> => {
        const known = endings.get(id);
        return known === undefined ? Effect.void : Fiber.await(known.fiber);
      };

      /** Has a wallet take away what it shows. */
      const cancel = (wallet: Listed) =>
        wallet.cancel === undefined ? Effect.void : ending(wallet.id, "cancelled", wallet.cancel);

      /** Runs what a wallet is asked, in place of what one was asked before. */
      const attempting = <A, E, R>(wallet: Listed, attempt: Effect.Effect<A, E, R>) =>
        Effect.tap(FiberHandle.run(attempts, attempt), (fiber) =>
          Effect.sync(() => {
            latest.set(wallet.id, fiber);
            fiber.addObserver(() => {
              if (latest.get(wallet.id) === fiber) latest.delete(wallet.id);
            });
          }),
        );

      /**
       * Starts an attempt and waits for it. It is given up with whoever waits, from the moment it
       * starts: between the two, nobody would be left to give it up.
       */
      const joined = <A, E, E2, R>(start: Effect.Effect<Fiber.Fiber<A, E>, E2, R>) =>
        Effect.uninterruptibleMask((restore) =>
          Effect.flatMap(start, (attempt) =>
            Effect.onInterrupt(restore(Fiber.join(attempt)), () => Fiber.interrupt(attempt)),
          ),
        );

      /**
       * Asks a wallet for its accounts, and connects it when it is still the one being asked. The
       * wallet asked before is given up. `given` runs `answered` once the wallet gave its accounts:
       * from then on it shows nothing that can be given up. `over` is the state it is asked over,
       * in place of `from`.
       */
      const ask = <E>(
        wallet: Listed,
        given: (answered: Effect.Effect<void>) => Effect.Effect<Answer, E, Scope.Scope>,
        over?: { readonly from: Reconnecting; readonly settled: Disconnected },
      ) => {
        let asking: Asking | undefined;
        let showing = true;
        const answered = Effect.sync(() => {
          showing = false;
        });
        const cancelled = Effect.suspend(() => (showing ? cancel(wallet) : Effect.void));
        // Given up by this one, it may have something to cancel.
        const before = latest.get(wallet.id);
        const ready = Effect.andThen(
          before === undefined ? Effect.void : Fiber.await(before),
          Effect.suspend(() => ended(wallet.id)),
        );
        const attempt = Effect.acquireUseRelease(
          change((now) => {
            const left = now.settled._tag === "Disconnected" ? now.settled.left : undefined;
            asking = { id: nextId(), wallet, left };
            return {
              ...(over === undefined ? now : settle(now, over.from, over.settled)),
              asking,
            };
          }),
          () =>
            Effect.andThen(
              ready,
              Effect.flatMap(
                Effect.onInterrupt(given(answered), () => cancelled),
                (answer) =>
                  Effect.flatMap(
                    open(wallet, answer, (now) =>
                      now.asking === asking ? { ...now, asking: undefined } : undefined,
                    ),
                    // Overtaken by another wallet: as interrupted, which it is about to be.
                    (opened) => (opened ? Effect.succeed(answer.connected) : Effect.interrupt),
                  ),
              ).pipe(Effect.scoped),
            ),
          // It answered, or was given up: the state it had, unless another wallet is asked by now.
          () => change((now) => (now.asking === asking ? { ...now, asking: undefined } : now)),
        );
        return attempting(wallet, attempt);
      };

      const reconnection = yield* reconnecting({
        wallets,
        kept,
        scope,
        patience: options.reconnectTimeout ?? "2 seconds",
        open,
        ask,
        names: storage.names,
      });

      /**
       * Has a wallet end what it keeps open for the app, and forget the page once its user left. It
       * does both at the same time, and one that dies takes nothing from the other.
       */
      const end = (
        what: "replaced" | "left",
        id: string,
        found: Effect.Effect<Listed | undefined>,
      ) =>
        Effect.suspend(() => {
          // Nothing was opened since: a wallet is asked again once its ending is over.
          const known = endings.get(id);
          if (known?.what === "left" || known?.what === what) return Effect.succeed(known.fiber);
          const wasEnded = known?.what === "replaced";
          return ending(
            id,
            what,
            Effect.flatMap(found, (wallet) => {
              // `forget` first: the wallet can still be asked something.
              const both = [
                what === "left" ? wallet?.forget : undefined,
                wasEnded ? undefined : wallet?.disconnect,
              ];
              const run = (work: Effect.Effect<void> = Effect.void) => Effect.exit(work);
              return Effect.flatMap(
                Effect.forEach(both, run, { concurrency: "unbounded" }),
                Exit.asVoidAll,
              );
            }),
          );
        });

      const connect = (wallet: Listed, accounts: Asks = Wallet.requestAccounts()) =>
        reconnection.stop.pipe(
          Effect.andThen(
            Effect.suspend(() =>
              ask(wallet, (answered) =>
                Effect.flatMap(wallet.provider, (provider) =>
                  answer(wallet, provider, Effect.tap(accounts, answered), ANSWERS),
                ),
              ),
            ),
          ),
          joined,
        );

      const prompt = <A, E, R>(wallet: Listed, asks: Effect.Effect<A, E, R>) =>
        Effect.suspend(() => {
          const { asking, session } = SubscriptionRef.getUnsafe(kept);
          // Overtaken before it began. With no wallet at all, `asks` says so itself.
          if (asking !== undefined || (session !== undefined && session.wallet !== wallet)) {
            return Effect.interrupt;
          }
          const asked = session === undefined ? asks : noted(session.provider, "Sign")(asks);
          const attempt = Effect.onInterrupt(asked, () => cancel(wallet));
          return joined(attempting(wallet, attempt));
        });

      /** Gives up whatever a wallet is being asked. */
      const giveUp = Effect.suspend(() =>
        Option.isNone(FiberHandle.getUnsafe(attempts))
          ? Effect.void
          : Effect.andThen(reconnection.stop, FiberHandle.clear(attempts)),
      );

      // --- the rest -----------------------------------------------------------------

      const disconnect = Effect.uninterruptibleMask(
        Effect.fnUntraced(function* (restore) {
          const before = yield* SubscriptionRef.getAndUpdate(kept, (now) => ({
            settled: leaving(now),
          }));
          yield* reconnection.stop;
          yield* FiberHandle.clear(attempts);
          if (before.session !== undefined) yield* Scope.close(before.session.scope, Exit.void);
          const running = yield* Effect.forEach(holders(before), ([id, found]) =>
            end("left", id, found),
          );
          yield* restore(Fiber.awaitAll(running));
        }),
      );

      /** Starts again from what another page stored, as a page that opens. */
      const restart = Effect.fnUntraced(function* (from: Disconnected | Reconnecting) {
        const { session } = yield* SubscriptionRef.getAndSet(kept, { settled: from });
        yield* FiberHandle.clear(attempts);
        if (session !== undefined) yield* Scope.close(session.scope, Exit.void);
        yield* reconnection.restart;
      }, Effect.uninterruptible);
      yield* Effect.forkScoped(Stream.runForEach(storage.changed, restart), {
        startImmediately: true,
      });

      /** The wallet to sign with: the connected one, once a reconnection that runs has ended. */
      const current: Effect.Effect<Open, SignerError> = Effect.suspend(() => {
        const now = SubscriptionRef.getUnsafe(kept);
        const state = shown(now);
        if (state._tag === "Connected" && now.session !== undefined) {
          return Effect.succeed(now.session);
        }
        // Then as the reconnection ended. A wallet the user picked meanwhile is not its to wait
        // for.
        const running = reconnection.running();
        if (running !== undefined && (state._tag === "Reconnecting" || !reconnection.stopped())) {
          return Effect.andThen(Fiber.await(running), current);
        }
        if (state._tag === "Connecting") return Effect.fail(beingAsked());
        return Effect.fail(
          state._tag === "Reconnecting"
            ? noWallet(
                `the connection to ${state.wallet} is not confirmed, which Connection.reconnect does`,
              )
            : noWallet(),
        );
      });

      const switchChain = Effect.fnUntraced(function* (chain: number | Chain.Chain) {
        const wallet = yield* current;
        const asked = typeof chain === "number" ? chain : chain.id;
        const { settled } = SubscriptionRef.getUnsafe(kept);
        const before = settled._tag === "Connected" ? settled.chainId : asked;
        const link = over(wallet.provider);
        // A payment that waits in the wallet may go out on the chain it is moved to.
        const { moved } = yield* Chains.make(wallet.provider, link, "switch");
        const chainId = yield* moved(asked, before, (prompting) =>
          link(switchTo(chain, prompting)),
        );
        // Not every wallet says `chainChanged`: the state has what the wallet answered.
        yield* wallet.answered(chainId);
        if (chainId !== asked) {
          return yield* new SignerError({
            reason: { _tag: "ChainMismatch" },
            message: `The wallet said it switched to chain ${asked}, and it is on chain ${chainId}`,
          });
        }
      });

      return {
        get,
        changes: SubscriptionRef.changes(kept).pipe(Stream.map(shown), Stream.changes),
        waiting: waiting(kept),
        connect,
        prompt,
        cancel: giveUp,
        reconnect: reconnection.run,
        disconnect,
        switchChain,
        session: current,
        openSession: Effect.suspend(() => {
          const { session } = SubscriptionRef.getUnsafe(kept);
          return session === undefined ? current : Effect.succeed(session);
        }),
      };
    }),
  );
