/**
 * The connection of an app: one state, and the wallet behind it.
 *
 * ```text
 * connect(wallet)         state → connecting
 *                         the wallet's provider, eth_requestAccounts, eth_chainId
 *                           accounts → connected. Its events are listened to, the wallet before is let go
 *                           a refusal, a failure, no account → the state it had
 *                         a second connect while one runs: the first is interrupted
 *
 * accountsChanged(list)   the accounts. An empty list → disconnected
 * chainChanged(id)        the chain
 * disconnect              eth_accounts: the wallet lost its chains, which may be for a moment
 *                           accounts → the accounts. None, or a failure → disconnected
 *
 * reconnect               only while `reconnecting`
 *                         waits for the remembered wallet among `Wallets`, up to `reconnectTimeout`,
 *                         and one turn for "injected", which announces nothing
 *                         its provider, eth_accounts, eth_chainId: up to `reconnectTimeout` again
 *                           accounts → connected. None, or too late → disconnected
 *
 * disconnect              the wallet is let go, state → disconnected
 * ```
 */
import {
  Array as Arr,
  Deferred,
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
import { type SignerRejected, SignerError } from "../../signer/errors.ts";
import { listen } from "../../signer/wallet/link.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { INJECTED, type Wallet as Listed, Wallets } from "../service.ts";
import { Connection, noWallet, type Session } from "./service.ts";
import {
  type Connected,
  type Connecting,
  type Disconnected,
  disconnected,
  type Reconnecting,
  remembered,
  type State,
} from "./state.ts";
import { connection, over, switchTo } from "./wallet.ts";

/** A session as the layer that opened it holds it: it is the one to close its scope. */
interface Open extends Session {
  readonly scope: Scope.Closeable;
}

/** What the layer keeps. The state an app sees is `asking`, or else `settled`. */
interface Kept {
  /** What the wallet last said, or what storage held. */
  readonly settled: Disconnected | Reconnecting | Connected;
  /** The wallet being asked to connect, shown until it answers. */
  readonly asking?: Connecting | undefined;
  /** The wallet `settled` is connected to. */
  readonly session?: Open | undefined;
}

const shown = (kept: Kept): State => kept.asking ?? kept.settled;

// An event carries what the request of the same name answers.
const accountsOf = Schema.decodeUnknownOption(Wallet.accounts.result);
const chainOf = Schema.decodeUnknownOption(Wallet.chainId.result);

/** `initial` is what storage held: a cookie on a server, the same cookie on the client. */
export const layer = (
  options: {
    readonly initial?: State;
    /** How long `reconnect` waits for the remembered wallet to show up. Default 2 seconds. */
    readonly reconnectTimeout?: Duration.Input;
  } = {},
): Layer.Layer<Connection, never, Wallets> =>
  Layer.effect(Connection)(
    Effect.gen(function* () {
      const wallets = yield* Wallets;
      const scope = yield* Effect.scope;
      const kept = yield* SubscriptionRef.make<Kept>({
        settled: remembered(options.initial ?? disconnected),
      });
      const change = (to: (now: Kept) => Kept) => SubscriptionRef.update(kept, to);
      const get = Effect.map(SubscriptionRef.get(kept), shown);

      // --- the connected wallet -------------------------------------------------

      /** The wallet of a session says something of itself. It is heard while it is the connected one. */
      const says = (session: Open, to: (connected: Connected) => Connected) =>
        change((now) =>
          now.session === session && now.settled.status === "connected"
            ? { ...now, settled: to(now.settled) }
            : now,
        );

      /** The wallet of a session is gone: nothing listens to it any more. */
      const leave = (session: Open) =>
        Effect.andThen(
          change((now) =>
            now.session === session ? { settled: disconnected, asking: now.asking } : now,
          ),
          Scope.close(session.scope, Exit.void),
        );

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
      // has changed the state when the listener returns. A payload that does not read says
      // nothing.
      const hear = (session: Open) =>
        listen(session.provider, {
          accountsChanged: (payload) =>
            void Effect.runFork(
              Option.match(accountsOf(payload), {
                onNone: () => Effect.void,
                onSome: holds(session),
              }),
            ),
          chainChanged: (payload) =>
            void Effect.runFork(
              Option.match(chainOf(payload), {
                onNone: () => Effect.void,
                onSome: (chainId) => says(session, (connected) => ({ ...connected, chainId })),
              }),
            ),
          // It lasts as long as the layer, not as the wallet: closing the session is its to do.
          disconnect: () => void Effect.runFork(Effect.forkIn(lost(session), scope)),
        });

      /**
       * Connects a wallet that gave its accounts, in place of the one before, and says whether
       * it did: not when `still` no longer holds, since what asked for it was overtaken.
       */
      const open = Effect.fnUntraced(function* (
        provider: Eip1193.Provider,
        connected: Connected,
        still: (now: Kept) => boolean,
      ) {
        const session: Open = { provider, scope: yield* Scope.fork(scope) };
        yield* Scope.provide(hear(session), session.scope);
        const replaced = yield* SubscriptionRef.modify(kept, (now) =>
          still(now) ? [now.session, { ...now, settled: connected, session }] : [session, now],
        );
        if (replaced !== undefined) yield* Scope.close(replaced.scope, Exit.void);
        return replaced !== session;
      }, Effect.uninterruptible);

      // --- connect ----------------------------------------------------------------

      /** The wallet being asked. A new one takes its place: one prompt is waited for at a time. */
      const attempts = yield* FiberHandle.make<Connected, SignerRejected | SignerError>();

      /** Asks a wallet for its accounts, and connects it when it is still the one being asked. */
      const ask = Effect.fnUntraced(function* (wallet: Listed, asking: Connecting) {
        const provider = yield* wallet.provider;
        const connected = yield* over(provider)(connection(wallet.id, Wallet.requestAccounts()));
        const opened = yield* open(provider, connected, (now) => now.asking === asking);
        // Overtaken by another wallet: as interrupted, which it is about to be.
        return opened ? connected : yield* Effect.interrupt;
      });

      const attempt = (wallet: Listed) => {
        const asking: Connecting = { status: "connecting", wallet: wallet.id };
        return Effect.acquireUseRelease(
          change((now) => ({ ...now, asking })),
          () => ask(wallet, asking),
          // It answered, or was given up: the state it had, unless another wallet is asked by now.
          () => change((now) => (now.asking === asking ? { ...now, asking: undefined } : now)),
        );
      };

      const connect = (wallet: Listed) =>
        Effect.flatMap(FiberHandle.run(attempts, attempt(wallet)), (asked) =>
          Effect.onInterrupt(Fiber.join(asked), () => Fiber.interrupt(asked)),
        );

      // --- reconnect --------------------------------------------------------------

      const patience = options.reconnectTimeout ?? "2 seconds";

      /**
       * The remembered wallet, once the page has it: wallets announce themselves one by one.
       * `window.ethereum` announces nothing. The page has it one turn after it was read, which
       * was before this, or it has it no more: another wallet took its place.
       */
      const awaited = (id: string) =>
        id === INJECTED
          ? Effect.yieldNow.pipe(
              Effect.andThen(wallets.get),
              Effect.map(Arr.findFirst((wallet) => wallet.id === id)),
              Effect.flatMap(Effect.fromOption),
            )
          : wallets.changes.pipe(
              Stream.flattenIterable,
              Stream.filter((wallet) => wallet.id === id),
              Stream.runHead,
              Effect.flatMap(Effect.fromOption),
              Effect.timeout(patience),
            );

      const confirm = Effect.fnUntraced(
        function* (from: Reconnecting) {
          const wallet = yield* awaited(from.wallet);
          // A wallet that is there and does not answer is waited for as long again, and no more.
          const { provider, connected } = yield* Effect.timeout(
            Effect.flatMap(wallet.provider, (provider) =>
              over(provider)(connection(wallet.id, Wallet.accounts())).pipe(
                Effect.map((connected) => ({ provider, connected })),
              ),
            ),
            patience,
          );
          yield* open(provider, connected, (now) => now.settled === from);
        },
        (confirmed, from) =>
          confirmed.pipe(
            // No such wallet, no account, or no answer in time: there is nothing to confirm.
            Effect.catch(() =>
              change((now) => (now.settled === from ? { ...now, settled: disconnected } : now)),
            ),
            Effect.andThen(get),
          ),
      );

      /** The reconnection that runs, for whoever waits for it. */
      let running: Effect.Effect<State> | undefined;

      const reconnect = Effect.suspend(() => {
        const from = shown(SubscriptionRef.getUnsafe(kept));
        if (from.status !== "reconnecting") return Effect.succeed(from);
        if (running !== undefined) return running;
        const ended = Deferred.makeUnsafe<State>();
        running = Deferred.await(ended);
        // It is no caller's own: one who gives up takes it from nobody who waits for it.
        return confirm(from).pipe(
          Effect.onExit((exit) => {
            running = undefined;
            return Deferred.done(ended, exit);
          }),
          Effect.forkIn(scope),
          Effect.andThen(Deferred.await(ended)),
        );
      });

      // --- the rest -----------------------------------------------------------------

      const disconnect = Effect.gen(function* () {
        yield* FiberHandle.clear(attempts);
        const before = yield* SubscriptionRef.getAndSet(kept, { settled: disconnected });
        if (before.session !== undefined) yield* Scope.close(before.session.scope, Exit.void);
      }).pipe(Effect.uninterruptible);

      /** The wallet to sign with: the connected one, once a reconnection that runs has ended. */
      const current: Effect.Effect<Open, SignerError> = Effect.suspend(() => {
        const now = SubscriptionRef.getUnsafe(kept);
        const state = shown(now);
        if (state.status === "connected" && now.session !== undefined) {
          return Effect.succeed(now.session);
        }
        // Then as the reconnection ended.
        if (state.status === "reconnecting" && running !== undefined) {
          return Effect.andThen(running, current);
        }
        return Effect.fail(
          state.status === "reconnecting"
            ? noWallet(
                `the connection to ${state.wallet} is not confirmed, which Connection.reconnect does`,
              )
            : noWallet(),
        );
      });

      const switchChain = Effect.fnUntraced(function* (chain: number | Chain.Any) {
        const wallet = yield* current;
        const asked = typeof chain === "number" ? chain : chain.id;
        const chainId = yield* over(wallet.provider)(switchTo(chain));
        // Not every wallet says `chainChanged`: the state has what the wallet answered.
        yield* says(wallet, (connected) => ({ ...connected, chainId }));
        if (chainId !== asked) {
          return yield* new SignerError({
            reason: "ChainMismatch",
            message: `The wallet said it switched to chain ${asked}, and it is on chain ${chainId}`,
          });
        }
      });

      return {
        get,
        changes: SubscriptionRef.changes(kept).pipe(Stream.map(shown), Stream.changes),
        connect,
        reconnect,
        disconnect,
        switchChain,
        session: current,
      };
    }),
  );
