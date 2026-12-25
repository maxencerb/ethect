/**
 * What an app runs when it opens: the wallet the page runs inside, or else the
 * remembered one, is connected without a click.
 *
 * ```text
 * connected                nothing
 *
 * connecting, by a click   nothing. When storage held a connection that is not confirmed: once the click
 *                          ended, as below. Connected or disconnected by it, nothing
 *
 * `asked`                  the wallet the user was picking when the page closed, before any other: they may
 *                          have approved since. Waited for as a remembered one, state → connecting
 *                          its provider, eth_accounts, eth_chainId: up to `patience`. No prompt
 *                            none → eth_accounts again, every 200 ms: an approval may be on its way
 *                            accounts → connected. A failure, or too late → as without it
 *
 * a host in the list       unless `left` names it, or the user connected or disconnected a wallet
 *                          since the page opened
 *                          state → connecting. It stays reconnecting when that is the wallet it names
 *                          its provider, eth_accounts, eth_chainId: up to `patience`
 *                            accounts → connected
 *                            none → connecting, eth_requestAccounts, for as long as the user takes
 *                              a refusal → disconnected, `left` names the host
 *                              accounts → eth_chainId, up to `patience` → connected
 *                            a failure, or too late → a warning, then as without a host
 *
 * a remembered wallet      waits for it to show up, up to `patience`. A host that does is taken first
 *                          one that was the host is not waited for: it is there at once, or the
 *                          page is open somewhere else
 *                          its provider, eth_accounts, eth_chainId: up to `patience` again
 *                            accounts → connected. None, a failure, or too late → disconnected
 *                          too late, or not there yet: it is waited for, and the page is told nothing of
 *                          it. Once it gives an account without a prompt → connected, unless the user
 *                          connected or disconnected a wallet, or another one is connected or asked. Nor
 *                          when storage names it no longer: its user left it in another tab
 *
 * neither                  disconnected
 *
 * ended, disconnected      a host that shows up later is taken, as above. One that did not answer in time
 *                          is waited for, and the page is told nothing of it: once it answers without a
 *                          prompt, it is taken as above. Until the user connects or disconnects a wallet
 * ```
 */
import {
  Cause,
  type Duration,
  Effect,
  Exit,
  Fiber,
  FiberHandle,
  Option,
  Schedule,
  type Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import { CodecError } from "../../errors/CodecError.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import { SignerError, type SignerRejected } from "../../signer/errors.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { INJECTED, type Wallet as Listed, type Wallets } from "../service.ts";
import { type Kept, settle as settling, shown } from "./kept.ts";
import {
  type Connected,
  type Disconnected,
  disconnected,
  type Reconnecting,
  type State,
  unasked,
} from "./state.ts";
import { type Answer, answer } from "./wallet.ts";

/** The connection it acts on. */
interface Connection {
  readonly wallets: Wallets["Service"];
  readonly kept: SubscriptionRef.SubscriptionRef<Kept>;
  readonly scope: Scope.Scope;
  /** How long a wallet has to show up, and then to answer without a prompt. */
  readonly patience: Duration.Input;
  /** Connects a wallet that gave its accounts, unless `from` says it was overtaken. */
  readonly open: (
    wallet: Listed,
    answer: Answer,
    from: (now: Kept) => Kept | undefined,
  ) => Effect.Effect<boolean>;
  /** Shows a wallet as connecting, and connects it with its answer. */
  readonly ask: <E>(
    wallet: Listed,
    answer: (answered: Effect.Effect<void>) => Effect.Effect<Answer, E, Scope.Scope>,
    /** The state it is asked over, in place of `from`. */
    over?: { readonly from: Reconnecting; readonly settled: Disconnected },
  ) => Effect.Effect<Fiber.Fiber<Connected, E>>;
  /** Whether storage still names this wallet as the connected one. */
  readonly names: (wallet: string) => boolean;
}

/**
 * What a reconnection found of a host: there is none, it did not answer in time, or there is
 * nothing more to wait for from it.
 */
type Host = "none" | "late" | "heard";

/** What is left to wait for once a reconnection has ended: a host, and the remembered wallet. */
interface Found {
  readonly host: Host;
  /** The remembered wallet, when it is not there yet or has not answered yet. */
  readonly late?: Wanted;
}

/** Finds a wallet in a list. */
type Wanted = (list: ReadonlyArray<Listed>) => Listed | undefined;

const hostIn: Wanted = (list) => list.find((wallet) => wallet.host);

/** The wallet is there, and has no account to give without a prompt. */
const isUnauthorized = (error: SignerRejected | SignerError) =>
  error._tag === "SignerError" && error.reason._tag === "Unauthorized";

/**
 * Whether the user left this host. `"injected"` names no wallet: one left under that id has
 * its own by now, or the other way around.
 */
const isLeft = (from: Disconnected | Reconnecting, host: Listed) =>
  from._tag === "Disconnected" &&
  from.left !== undefined &&
  (from.left === host.id || from.left === INJECTED || host.id === INJECTED);

/** Why a wallet that was asked did not connect. */
type Failure = SignerRejected | SignerError | Cause.TimeoutError;

const broke = new SignerError({ reason: { _tag: "Unknown" }, message: "The wallet broke" });

/** A failure for the log. What an unreadable answer held stays out of it. */
const why = (error: Exclude<Failure, SignerRejected>): string => {
  if (error._tag === "TimeoutError") return "it did not answer in time";
  return error.cause instanceof CodecError
    ? `it answered ${error.cause.method} in a shape that cannot be read`
    : error.message;
};

/**
 * Says in the log that the host did not connect: the page only sees that no wallet is connected.
 * A refusal is no failure, and one that broke is in the log already.
 */
const missed = (host: Listed, error: Failure) =>
  error._tag === "SignerRejected" || error === broke
    ? Effect.void
    : Effect.logWarning(`${host.name}, the wallet around the page, did not connect: ${why(error)}`);

export const make = Effect.fnUntraced(function* (connection: Connection) {
  const { wallets, kept, scope, patience, open, ask, names } = connection;
  const now = Effect.sync(() => SubscriptionRef.getUnsafe(kept));
  /** The user connected or disconnected a wallet: this page takes no host by itself any more. */
  let acted = false;

  // --- what it does -------------------------------------------------------------

  /** Ends in `to` the reconnection that started `from`, unless something else ended it. */
  const settle = (from: Disconnected | Reconnecting, to: Disconnected | Reconnecting) =>
    SubscriptionRef.update(kept, (now) => settling(now, from, to));

  /** The first wallet that `wanted` finds, in the list now or in a later one. */
  const first = (wanted: Wanted) =>
    wallets.changes.pipe(
      Stream.map(wanted),
      Stream.filter((wallet) => wallet !== undefined),
      Stream.runHead,
    );
  const soon = (wanted: Wanted) =>
    Effect.map(Effect.timeoutOption(first(wanted), patience), Option.flatten);

  /**
   * Takes the provider of a wallet, once, and asks it something that shows no prompt. A wallet that
   * dies is a wallet that fails.
   */
  const unprompted = <A>(
    wallet: Listed,
    ask: (
      provider: Eip1193.Provider,
    ) => Effect.Effect<A, SignerRejected | SignerError, Scope.Scope>,
  ) =>
    Effect.flatMap(wallet.provider, ask).pipe(
      Effect.catchDefect((defect) =>
        Effect.andThen(
          Effect.logWarning(`The wallet ${wallet.id} broke when it was asked`, defect),
          Effect.fail(broke),
        ),
      ),
    );

  /** What a wallet gives without a prompt. It is `Connected` when it has an account to give. */
  const silent = (wallet: Listed) =>
    unprompted(wallet, (provider) =>
      Effect.catchIf(answer(wallet, provider, Wallet.accounts()), isUnauthorized, () =>
        Effect.succeed({ provider, connected: undefined }),
      ),
    );
  /** The same, for as long as a page waits for it. */
  const silently = (wallet: Listed) => Effect.timeout(silent(wallet), patience);

  /** The same, asked again until it has one: an approval on a phone may be on its way. */
  const patiently = (wallet: Listed) =>
    unprompted(wallet, (provider) =>
      Effect.retry(answer(wallet, provider, Wallet.accounts()), {
        // The wallet around the page is not on its way: it is asked with a prompt next.
        while: (error) => wallet.host !== true && isUnauthorized(error),
        schedule: Schedule.spaced("200 millis"),
      }),
    ).pipe(Effect.timeout(patience));

  /** Asks the host as a click does. A refusal is remembered: the next page would ask again. */
  const prompting =
    (from: Disconnected | Reconnecting, host: Listed, provider: Eip1193.Provider) =>
    (answered: Effect.Effect<void>) =>
      answer(host, provider, Effect.tap(Wallet.requestAccounts(), answered), patience).pipe(
        Effect.tapErrorTag("SignerRejected", () =>
          settle(from, { ...disconnected, left: host.id }),
        ),
      );

  /** Done when the host has answered, or when the user did something else meanwhile. */
  const asked = (
    host: Listed,
    given: (answered: Effect.Effect<void>) => Effect.Effect<Answer, Failure, Scope.Scope>,
    over?: Parameters<Connection["ask"]>[2],
  ) =>
    Effect.flatMap(Effect.flatMap(ask(host, given, over), Fiber.await), (exit) =>
      Option.match(Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none(), {
        onNone: () => Effect.void,
        onSome: (failed) => missed(host, failed),
      }),
    );

  /** Connects a host, unless the user said otherwise: in this page, or in one before. */
  const enter = (from: Disconnected | Reconnecting, host: Listed): Effect.Effect<Host> =>
    Effect.suspend(() => {
      if (acted || isLeft(from, host)) return Effect.succeed("heard");
      let heard: Host = "late";
      const ended = asked(host, (answered) =>
        Effect.flatMap(silently(host), (given) => {
          heard = "heard";
          return given.connected === undefined
            ? prompting(from, host, given.provider)(answered)
            : Effect.succeed(given);
        }),
      );
      return Effect.map(ended, () => heard);
    });

  /** Confirms the remembered wallet. It is the host as well when the page was here before. */
  const confirm = (from: Reconnecting, wallet: Listed): Effect.Effect<Host | "failed"> =>
    silently(wallet).pipe(
      Effect.flatMap((given) => {
        if (given.connected !== undefined) {
          return open(wallet, given, (now) => (now.settled === from ? now : undefined));
        }
        return wallet.host && !acted
          ? asked(wallet, prompting(disconnected, wallet, given.provider), {
              from,
              settled: disconnected,
            })
          : settle(from, disconnected);
      }),
      Effect.scoped,
      Effect.as<Host | "failed">("heard"),
      Effect.catch((failed) =>
        Effect.andThen(
          wallet.host ? missed(wallet, failed) : Effect.void,
          Effect.as(
            settle(from, disconnected),
            wallet.host || failed._tag === "TimeoutError" ? ("late" as const) : ("failed" as const),
          ),
        ),
      ),
    );

  // --- the order it does it in ----------------------------------------------------

  /** With a remembered wallet. */
  const again = Effect.fnUntraced(function* (from: Reconnecting): Effect.fn.Return<Found> {
    const remembered: Wanted = (list) => list.find((wallet) => wallet.id === from.wallet);
    // The host of the last visit is there from the start, or this page is open somewhere else.
    const find = (wanted: Wanted) =>
      from.host
        ? Effect.map(wallets.get, (list) => Option.fromUndefinedOr(wanted(list)))
        : soon(wanted);
    const found = yield* find((list) => hostIn(list) ?? remembered(list));
    const host = Option.isSome(found) && found.value.host === true;
    const another = Option.filter(found, (wallet) => wallet.id !== from.wallet);
    const heard = Option.isSome(another) ? yield* enter(from, another.value) : "none";
    if ((yield* now).settled !== from) return { host: heard };
    // The host gave nothing, or there is none.
    const wallet = Option.isSome(another) ? yield* find(remembered) : found;
    const confirmed = yield* Option.match(wallet, {
      onNone: () => Effect.as(settle(from, disconnected), "none" as const),
      onSome: (known) => confirm(from, known),
    });
    if (host && Option.isNone(another)) {
      return { host: confirmed === "failed" ? "heard" : confirmed };
    }
    const isLate = !from.host && (confirmed === "none" || confirmed === "late");
    return { host: heard, ...(isLate && { late: remembered }) };
  });

  /** With none, the page waits for nothing: the host is in the list, or it comes later. */
  const anew = Effect.fnUntraced(function* (from: Disconnected) {
    const host = hostIn(yield* wallets.get);
    const heard: Host = host === undefined ? "none" : yield* enter(from, host);
    // Missed by an earlier one, it is waited for still.
    const late = missing?.from === from ? { late: missing.late } : undefined;
    return { host: heard, ...late } satisfies Found;
  });

  /**
   * A host once it answers what shows no prompt, however long it takes. One that fails is asked
   * again when the list has it anew: it may be in it only for as long as it can answer.
   */
  const answered = (from: Disconnected) =>
    wallets.changes.pipe(
      Stream.map(hostIn),
      Stream.changes,
      Stream.switchMap((host) =>
        host === undefined || acted || isLeft(from, host)
          ? Stream.empty
          : Stream.fromEffect(Effect.option(Effect.as(Effect.scoped(silent(host)), host))),
      ),
      Stream.filter(Option.isSome),
      Stream.runHead,
      Effect.map(Option.flatten),
    );

  /**
   * Waits for a host that shows up later, or that did not answer in time: some apps give a page its
   * wallet once it has loaded.
   */
  const lateHost = Effect.fnUntraced(function* (from: Disconnected, found: "none" | "late") {
    const host = found === "late" ? Option.none() : yield* first(hostIn);
    const heard = Option.isSome(host) ? yield* enter(from, host.value) : "late";
    // it was tried, and the user is shown nothing until it can be connected
    const slow = heard === "late" ? yield* answered(from) : Option.none();
    if (Option.isSome(slow)) yield* enter(from, slow.value);
  });

  /**
   * Connects the remembered wallet once it gives an account, however long it takes: an extension
   * starts slowly in a browser that was just opened. It shows no prompt, and the page is shown
   * nothing before. One that answers that it has none, or fails, is asked no more. Says whether it
   * is connected.
   */
  const lateWallet = (from: Disconnected, remembered: Wanted) =>
    wallets.changes.pipe(
      Stream.map(remembered),
      Stream.changes,
      Stream.switchMap((wallet) =>
        // The host is waited for on its own.
        wallet === undefined || wallet.host
          ? Stream.empty
          : silent(wallet).pipe(
              Effect.flatMap((given) =>
                given.connected === undefined
                  ? Effect.succeed(false)
                  : open(wallet, given, (now) => {
                      const taken =
                        now.settled === from &&
                        now.asking === undefined &&
                        !acted &&
                        names(wallet.id);
                      return taken ? now : undefined;
                    }),
              ),
              Effect.scoped,
              Effect.orElseSucceed(() => false),
              Stream.fromEffect,
            ),
      ),
      Stream.runHead,
      Effect.map(Option.getOrElse(() => false)),
    );

  /** Waits for what a reconnection has not heard of, for as long as nothing else is connected. */
  const late = yield* FiberHandle.make();
  /** The remembered wallet that is waited for, and the state it was missed in. */
  let missing: { readonly from: Disconnected; readonly late: Wanted } | undefined;
  const watch = (from: Disconnected, { host, late: remembered }: Found) => {
    missing = remembered && { from, late: remembered };
    return FiberHandle.run(
      late,
      Effect.raceFirst(
        Effect.andThen(host === "heard" ? Effect.void : lateHost(from, host), Effect.never),
        // Connected, it keeps its place: no host is waited for any more.
        remembered === undefined
          ? Effect.never
          : Effect.flatMap(lateWallet(from, remembered), (opened) =>
              opened ? Effect.void : Effect.never,
            ),
      ),
    );
  };

  /**
   * Asks the wallet the user was picking when the page closed. Gives what is left to do, or
   * nothing: it is connected, or the user did something else.
   */
  const resume = Effect.fnUntraced(function* (from: Disconnected | Reconnecting) {
    if (from.asked === undefined) return from;
    const rest = unasked(from);
    const found = yield* soon((list) => list.find(({ id }) => id === from.asked));
    if (Option.isSome(found) && !acted) {
      const wallet = found.value;
      const asking = yield* ask(wallet, (answered) =>
        // It shows its user nothing: there is nothing to give up.
        answered.pipe(
          Effect.andThen(patiently(wallet)),
          Effect.onError(() => settle(from, rest)),
        ),
      );
      yield* Fiber.await(asking);
    }
    yield* settle(from, rest);
    return (yield* now).settled === rest ? rest : undefined;
  });

  const reconnection = Effect.fnUntraced(function* (stored: Disconnected | Reconnecting) {
    // what an earlier one waits for, this one looks for itself
    yield* FiberHandle.clear(late);
    const from = yield* resume(stored);
    // It is connected, or the user did something else.
    if (from === undefined) return shown(yield* now);
    const found = yield* from._tag === "Disconnected" ? anew(from) : again(from);
    const { settled } = yield* now;
    if (settled._tag === "Disconnected") yield* watch(settled, found);
    return shown(yield* now);
  });

  // --- who runs it ------------------------------------------------------------------

  /** The reconnection that runs, for whoever waits for it. */
  let running: Fiber.Fiber<State> | undefined;

  /**
   * The reconnection of a connection that is not confirmed, once the click that is asked has ended.
   */
  const afterClick = SubscriptionRef.changes(kept).pipe(
    Stream.filter(({ asking }) => asking === undefined),
    Stream.runHead,
    Effect.andThen(now),
    Effect.flatMap((kept) =>
      kept.settled._tag === "Reconnecting"
        ? reconnection(kept.settled)
        : Effect.succeed(shown(kept)),
    ),
  );

  const run = Effect.suspend(() => {
    if (running !== undefined) return Fiber.join(running);
    const state = SubscriptionRef.getUnsafe(kept);
    const { settled } = state;
    const clicked = state.asking !== undefined;
    if (settled._tag === "Connected" || (clicked && settled._tag === "Disconnected")) {
      return Effect.succeed(shown(state));
    }
    // It is no caller's own: one who gives up takes it from nobody who waits for it. It starts
    // before the page goes on, which finds the state it leads to.
    // It is known from the moment it starts: one who gives up between the two would leave it
    // unknown, and the next caller would start another.
    return Effect.uninterruptibleMask((restore) =>
      Effect.flatMap(
        Effect.forkIn(clicked ? afterClick : reconnection(settled), scope, {
          startImmediately: true,
        }),
        (fiber) => {
          running = fiber;
          fiber.addObserver(() => (running = undefined));
          return restore(Fiber.join(fiber));
        },
      ),
    );
  });

  return {
    /** One reconnection for all who ask. */
    run,
    /** The reconnection that runs, or `undefined` when none does. */
    running: () => running,
    /** The user connects or disconnects a wallet: no host is taken by itself from now on. */
    stop: Effect.sync(() => {
      acted = true;
    }),
    /** A page that opens: what its user did before was in another life of it. One that runs ends. */
    restart: Effect.gen(function* () {
      acted = false;
      if (running !== undefined) yield* Fiber.await(running);
      yield* Effect.forkIn(run, scope);
    }),
    /** The user did since the page opened: a wallet that is asked is one they picked. */
    stopped: () => acted,
  };
});
