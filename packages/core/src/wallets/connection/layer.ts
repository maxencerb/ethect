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
 * reconnect               see `reconnect.ts`
 *
 * disconnect              the wallet is let go, state → disconnected, `left`
 *                         the wallet's own `disconnect`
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
import { listen } from "../../signer/wallet/link.ts";
import { type Wallet as Listed, Wallets } from "../service.ts";
import { type Kept, leaving, type Open, shown } from "./kept.ts";
import { make as reconnecting } from "./reconnect.ts";
import { Connection, noWallet } from "./service.ts";
import { type Connected, type Connecting, disconnected, remembered, type State } from "./state.ts";
import { type Answer, answer, over, switchTo } from "./wallet.ts";

// An event carries what the request of the same name answers.
const accountsOf = Schema.decodeUnknownOption(Wallet.accounts.result);
const chainOf = Schema.decodeUnknownOption(Wallet.chainId.result);

/** `initial` is what storage held: a cookie on a server, the same cookie on the client. */
export const layer = (
  options: {
    readonly initial?: State;
    /** How long `reconnect` waits for a wallet to show up, then for its answer. Default 2 seconds. */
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
        wallet: Listed,
        { provider, connected }: Answer,
        still: (now: Kept) => boolean,
      ) {
        const session: Open = { wallet, provider, scope: yield* Scope.fork(scope) };
        yield* Scope.provide(hear(session), session.scope);
        const replaced = yield* SubscriptionRef.modify(kept, (now) =>
          still(now) ? [now.session, { ...now, settled: connected, session }] : [session, now],
        );
        if (replaced !== undefined) yield* Scope.close(replaced.scope, Exit.void);
        return replaced !== session;
      }, Effect.uninterruptible);

      // --- connect ----------------------------------------------------------------

      /** The wallet being asked. A new one takes its place: one prompt is waited for at a time. */
      const attempts = yield* FiberHandle.make<Connected, unknown>();

      /**
       * Asks a wallet for its accounts, and connects it when it is still the one being asked. The
       * wallet asked before is given up.
       */
      const ask = <E>(wallet: Listed, given: Effect.Effect<Answer, E>) => {
        const asking: Connecting = { status: "connecting", wallet: wallet.id };
        const attempt = Effect.acquireUseRelease(
          change((now) => ({ ...now, asking })),
          () =>
            Effect.flatMap(given, (answer) =>
              Effect.flatMap(
                open(wallet, answer, (now) => now.asking === asking),
                // Overtaken by another wallet: as interrupted, which it is about to be.
                (opened) => (opened ? Effect.succeed(answer.connected) : Effect.interrupt),
              ),
            ),
          // It answered, or was given up: the state it had, unless another wallet is asked by now.
          () => change((now) => (now.asking === asking ? { ...now, asking: undefined } : now)),
        );
        return FiberHandle.run(attempts, attempt);
      };

      const reconnection = yield* reconnecting({
        wallets,
        kept,
        scope,
        patience: options.reconnectTimeout ?? "2 seconds",
        open,
        ask,
      });

      const connect = (wallet: Listed) =>
        reconnection.stop.pipe(
          Effect.andThen(ask(wallet, answer(wallet, Wallet.requestAccounts()))),
          Effect.flatMap((asked) =>
            Effect.onInterrupt(Fiber.join(asked), () => Fiber.interrupt(asked)),
          ),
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
          // A stored connection that was not confirmed may have something open all the same.
          const stored =
            before.settled.status === "reconnecting" ? before.settled.wallet : undefined;
          const wallet =
            before.session?.wallet ?? (yield* wallets.get).find(({ id }) => id === stored);
          if (wallet?.disconnect === undefined) return;
          // It is the layer's to end: whoever asked may give up waiting, as a component that goes.
          const ending = yield* wallet.disconnect.pipe(
            Effect.ignoreCause({
              log: "Warn",
              message: `The wallet ${wallet.id} did not end its connection`,
            }),
            Effect.forkIn(scope),
          );
          yield* restore(Fiber.await(ending));
        }),
      );

      /** The wallet to sign with: the connected one, once a reconnection that runs has ended. */
      const current: Effect.Effect<Open, SignerError> = Effect.suspend(() => {
        const now = SubscriptionRef.getUnsafe(kept);
        const state = shown(now);
        if (state.status === "connected" && now.session !== undefined) {
          return Effect.succeed(now.session);
        }
        // Then as the reconnection ended.
        const running = reconnection.running();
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
        reconnect: reconnection.run,
        disconnect,
        switchChain,
        session: current,
      };
    }),
  );
