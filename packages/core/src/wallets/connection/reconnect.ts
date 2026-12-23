/**
 * What an app runs when it opens: the wallet the page runs inside, or else the
 * remembered one, is connected without a click.
 *
 * ```text
 * connecting, connected    nothing
 *
 * a host in the list       unless `left` names it
 *                          state → connecting. It stays reconnecting when that is the wallet it names
 *                          its provider, eth_accounts, eth_chainId: up to `patience`
 *                            accounts → connected
 *                            none → connecting, eth_requestAccounts, for as long as the user takes
 *                              a refusal → disconnected, `left` names the host
 *                            a failure, or too late → as without a host
 *
 * a remembered wallet      waits for it to show up, up to `patience`. A host that does is taken first
 *                          its provider, eth_accounts, eth_chainId: up to `patience` again
 *                            accounts → connected. None, a failure, or too late → disconnected
 *
 * neither                  disconnected
 *
 * ended, with no host      the first host that shows up later is taken, until the user connects or
 *                          disconnects a wallet
 * ```
 */
import {
  type Cause,
  Deferred,
  type Duration,
  Effect,
  Fiber,
  FiberHandle,
  Option,
  type Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type { SignerError, SignerRejected } from "../../signer/errors.ts";
import type { Wallet as Listed, Wallets } from "../service.ts";
import { type Kept, shown } from "./kept.ts";
import {
  type Connected,
  type Disconnected,
  disconnected,
  type Reconnecting,
  type State,
} from "./state.ts";
import { type Answer, answer } from "./wallet.ts";

/** The connection it acts on. */
interface Connection {
  readonly wallets: Wallets["Service"];
  readonly kept: SubscriptionRef.SubscriptionRef<Kept>;
  readonly scope: Scope.Scope;
  /** How long a wallet has to show up, and then to answer without a prompt. */
  readonly patience: Duration.Input;
  /** Connects a wallet that gave its accounts, when `still` holds. */
  readonly open: (
    wallet: Listed,
    answer: Answer,
    still: (now: Kept) => boolean,
  ) => Effect.Effect<boolean>;
  /** Shows a wallet as connecting, and connects it with its answer. */
  readonly ask: <E>(
    wallet: Listed,
    answer: Effect.Effect<Answer, E>,
  ) => Effect.Effect<Fiber.Fiber<Connected, E>>;
}

/** Finds a wallet in a list. */
type Wanted = (list: ReadonlyArray<Listed>) => Listed | undefined;

const hostIn: Wanted = (list) => list.find((wallet) => wallet.host);

/** The wallet is there, and has no account to give without a prompt. */
const isUnauthorized = (error: SignerRejected | SignerError | Cause.TimeoutError) =>
  error._tag === "SignerError" && error.reason === "Unauthorized";

export const make = Effect.fnUntraced(function* (connection: Connection) {
  const { wallets, kept, scope, patience, open, ask } = connection;
  const now = Effect.sync(() => SubscriptionRef.getUnsafe(kept));

  // --- what it does -------------------------------------------------------------

  /** Ends in `to` the reconnection that started `from`, unless something else ended it. */
  const settle = (from: Disconnected | Reconnecting, to: Disconnected) =>
    SubscriptionRef.update(kept, (now) => (now.settled === from ? { ...now, settled: to } : now));

  /** The first wallet that `wanted` finds, in the list now or in a later one. */
  const first = (wanted: Wanted) =>
    wallets.changes.pipe(
      Stream.map(wanted),
      Stream.filter((wallet) => wallet !== undefined),
      Stream.runHead,
    );
  const soon = (wanted: Wanted) =>
    Effect.map(Effect.timeoutOption(first(wanted), patience), Option.flatten);

  const silently = (wallet: Listed) => Effect.timeout(answer(wallet, Wallet.accounts()), patience);

  /** Asks the host as a click does. A refusal is remembered: the next page would ask again. */
  const prompting = (from: Disconnected | Reconnecting, host: Listed) =>
    answer(host, Wallet.requestAccounts()).pipe(
      Effect.tapErrorTag("SignerRejected", () => settle(from, { ...disconnected, left: host.id })),
    );

  /** Done when the host has answered, or when the user did something else meanwhile. */
  const asked = <E>(host: Listed, given: Effect.Effect<Answer, E>) =>
    Effect.asVoid(Effect.flatMap(ask(host, given), Fiber.await));

  const enter = (from: Disconnected | Reconnecting, host: Listed) =>
    from.status === "disconnected" && from.left === host.id
      ? Effect.void
      : asked(
          host,
          Effect.catchIf(silently(host), isUnauthorized, () => prompting(from, host)),
        );

  /** Confirms the remembered wallet. It is the host as well when the page was here before. */
  const confirm = (from: Reconnecting, wallet: Listed) =>
    silently(wallet).pipe(
      Effect.flatMap((given) => open(wallet, given, (now) => now.settled === from)),
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.flatMap(now, ({ settled, asking }) =>
          wallet.host && isUnauthorized(error) && settled === from && asking === undefined
            ? asked(
                wallet,
                Effect.andThen(settle(from, disconnected), prompting(disconnected, wallet)),
              )
            : settle(from, disconnected),
        ),
      ),
    );

  // --- the order it does it in ----------------------------------------------------

  /** With a remembered wallet. Says whether a host was found. */
  const again = Effect.fnUntraced(function* (from: Reconnecting) {
    const remembered: Wanted = (list) => list.find((wallet) => wallet.id === from.wallet);
    const found = yield* soon((list) => hostIn(list) ?? remembered(list));
    const host = Option.isSome(found) && found.value.host === true;
    const another = Option.filter(found, (wallet) => wallet.id !== from.wallet);
    if (Option.isSome(another)) yield* enter(from, another.value);
    if ((yield* now).settled !== from) return host;
    // The host gave nothing, or there is none.
    const wallet = Option.isSome(another) ? yield* soon(remembered) : found;
    yield* Option.match(wallet, {
      onNone: () => settle(from, disconnected),
      onSome: (known) => confirm(from, known),
    });
    return host;
  });

  /** With none, the page waits for nothing: the host is in the list, or it comes later. */
  const anew = Effect.fnUntraced(function* (from: Disconnected) {
    const host = hostIn(yield* wallets.get);
    if (host !== undefined) yield* enter(from, host);
    return host !== undefined;
  });

  /** Waits for a host that shows up later: some apps give a page its wallet once it has loaded. */
  const late = yield* FiberHandle.make();
  let acted = false;
  const watch = (from: Disconnected) =>
    FiberHandle.run(
      late,
      Effect.flatMap(
        first(hostIn),
        Option.match({ onNone: () => Effect.void, onSome: (host) => enter(from, host) }),
      ),
    );

  const reconnection = Effect.fnUntraced(function* (from: Disconnected | Reconnecting) {
    const host = yield* from.status === "disconnected" ? anew(from) : again(from);
    const { settled } = yield* now;
    if (!host && !acted && settled.status === "disconnected") yield* watch(settled);
    return shown(yield* now);
  });

  // --- who runs it ------------------------------------------------------------------

  /** The reconnection that runs, for whoever waits for it. */
  let running: Effect.Effect<State> | undefined;

  const run = Effect.suspend(() => {
    if (running !== undefined) return running;
    const { settled, asking } = SubscriptionRef.getUnsafe(kept);
    if (asking !== undefined) return Effect.succeed<State>(asking);
    if (settled.status === "connected") return Effect.succeed<State>(settled);
    const ended = Deferred.makeUnsafe<State>();
    running = Deferred.await(ended);
    acted = false;
    // It is no caller's own: one who gives up takes it from nobody who waits for it.
    return reconnection(settled).pipe(
      Effect.onExit((exit) => {
        running = undefined;
        return Deferred.done(ended, exit);
      }),
      Effect.forkIn(scope),
      Effect.andThen(Deferred.await(ended)),
    );
  });

  return {
    /** One reconnection for all who ask. */
    run,
    /** Done when the reconnection that runs has ended, or `undefined` when none does. */
    running: () => running,
    /** The user connects or disconnects a wallet: a host is no longer waited for. */
    stop: Effect.suspend(() => {
      acted = true;
      return FiberHandle.clear(late);
    }),
  };
});
