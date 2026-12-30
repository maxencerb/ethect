/**
 * What the wallets are asked, for the components of the page. None of it belongs to the component that
 * asks: an extension may say yes once the list is closed, and that component is gone by then.
 *
 * ```text
 * pick(wallet)    Connection.connect. Another one takes its place. A wallet that is asked already, or is
 *                 connected, is not asked again
 * heard           what waits in the wallet, as `Connection.waiting` says it. A network that was picked in
 *                 the panel is said there: the rest of the page is quiet about it
 * handOver        the code has left the page, by its link or a copy
 * openApp         on a phone, follows the link of the app that is asked, if the browser lets it. Once
 *                 for each request
 * openWallet      in a press: the window that the browser refused, or the link to the app
 * leave           a failure is forgotten
 *                 a code that nobody has                  given up
 *                 one that is on its way                  given up: nobody would see it
 *                 one that left the page, or was taken    still asked: an app may say yes
 *                 an extension, a window, an app          still asked
 *
 * move(network)   Connection.switchChain, with all that a wallet needs to add it. A network that the
 *                 wallet still asks for is not asked again
 *                 the one before is still asked: most wallets have to answer it first, and say so.
 *                 Once nothing waits in the wallet, that is not said any more
 *                 all are given up once the wallet went to another network, or is not the connected one
 * ```
 */
import { Cause, Effect, Exit, FiberHandle, FiberMap, Option, Redacted } from "effect";
import type { Connection, Signer, Transport, Wallets } from "@ethect/core";
import { type Code, type Moving, type Picked, Shown, type State, type Waiting } from "./data.ts";
import { failureOf, movingFailure } from "./failures.ts";
import type { Kept } from "./kept.ts";
import { follow, isPressed } from "./phone.ts";
import { heldOf } from "./reading.ts";

const shownOf = (shown: Wallets.Shown): Shown => {
  switch (shown._tag) {
    case "Code":
      return Shown.Code({ hasLink: shown.link !== undefined });
    case "Window":
      return Shown.Window();
    case "App":
      return Shown.App({ link: shown.link });
  }
};

/** The code that there is, with the key in it. */
export const codeOf = ({ shown, state: { waiting } }: Kept): Code | null =>
  shown?._tag === "Code" && waiting !== null
    ? {
        id: waiting.id,
        uri: Redacted.make(shown.uri),
        ...(shown.link !== undefined && { link: Redacted.make(shown.link) }),
      }
    : null;

/** What waits, as data. */
const waitingOf = ({ shows, ...asked }: Connection.Waiting): Waiting => ({
  ...asked,
  shows: Option.getOrNull(Option.map(shows, shownOf)),
});

type Ended = Exit.Exit<unknown, Signer.Rejected | Signer.Error>;

/**
 * Why a request failed: nothing when it did not, and when it was given up, by the page, by another one
 * that took its place, or by the person who disconnects. `broke` is for one that died.
 */
const failureIn = <F>(
  exit: Ended,
  why: (error: Signer.Rejected | Signer.Error) => F,
  broke: F,
): F | null => {
  if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) return null;
  return Option.match(Cause.findErrorOption(exit.cause), { onNone: () => broke, onSome: why });
};

/** Says a failure to the developer, whose page says it in other words. A no is none. */
const log = (what: string, exit: Ended) =>
  Effect.suspend(() => {
    if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) return Effect.void;
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    if (error?._tag === "SignerRejected") return Effect.void;
    if (error === undefined) return Effect.logWarning(what, exit.cause);
    // what an answer that cannot be read held stays out of the log
    return Effect.logWarning(
      error.cause?._tag === "CodecError"
        ? `${what}: it answered ${error.cause.method} in a shape that cannot be read`
        : `${what}: ${error.message}`,
    );
  });

const isPhone = ({ wallets }: State, id: string) =>
  wallets.some((wallet) => wallet.id === id && (wallet.kind === "phone" || wallet.kind === "any"));

/** A request for a network that the wallet has not answered. */
interface Going {
  readonly moving: Moving;
  readonly wallet: string;
  /** Where the wallet was as it was asked. */
  readonly from: number;
}

export const make = Effect.fnUntraced(function* (page: {
  readonly connection: Connection.Connection["Service"];
  readonly wallets: Wallets.Wallets["Service"];
  readonly chains: Transport.Chains["Service"];
  readonly now: () => Kept;
  /** Changes a part of the state, and what goes with it. */
  readonly set: (change: Partial<State>, more?: Partial<Kept>) => Effect.Effect<void>;
}) {
  const { chains, connection, now, set, wallets } = page;
  const attempts = yield* FiberHandle.make<void>();
  const moves = yield* FiberMap.make<number, void>();
  /** Those that the wallet has not answered, by the network. */
  const going = new Map<number, Going>();

  /** The last request to connect that was heard of. */
  let asked: Pick<Waiting, "id" | "wallet"> | undefined;
  /** The request whose code an app may have. */
  let given: number | undefined;
  /** The request whose app was opened: it is by itself, once. */
  let opened: number | undefined;
  /** Whether something waited in the wallet as the last network was picked. */
  let isBehind = false;

  const heard = (waiting: Option.Option<Connection.Waiting>): Partial<State> => {
    const { places, state } = now();
    const { moving, waiting: before } = state;
    const next = Option.getOrNull(Option.map(waiting, waitingOf));
    if (next?.for === "Connect") asked = next;
    // the code is gone, and the request is not: a wallet took it
    const wasCode = before?.shows?._tag === "Code" && before.id === next?.id;
    if (wasCode && next?.shows === null) given = before.id;
    if (next?.id === before?.id) return { waiting: next };
    if (next === null && isBehind && moving?.failure?.reason === "pending") {
      return { waiting: null, quiet: null, moving: null };
    }
    const isPicked = next?.for === "Switch" && moving !== null && moving.failure === null;
    // with nothing to say it again, a press on the button is for the account
    const canRemind = places.some(({ what }) => what === "Request");
    return { waiting: next, quiet: isPicked && canRemind ? next.id : null };
  };

  const pick = Effect.fnUntraced(function* (id: string) {
    const { picked } = now().state;
    if (picked?.wallet === id && picked.failure === null) return;
    const state = yield* connection.get;
    if (state._tag === "Connected" && state.wallet === id) return;
    const wallet = (yield* wallets.get).find((one) => one.id === id);
    if (wallet === undefined) return;
    const mine: Picked = { wallet: id, failure: null };
    const end = (exit: Ended) =>
      Effect.suspend(() => {
        if (now().state.picked !== mine) return Effect.void;
        const failure = failureIn(exit, failureOf, { reason: "unknown" });
        return set({ picked: failure && { ...mine, failure } });
      });
    const attempt = connection
      .connect(wallet)
      .pipe(Effect.onExit((exit) => Effect.andThen(log(`${id} did not connect`, exit), end(exit))));
    yield* set({ picked: mine });
    yield* FiberHandle.run(attempts, Effect.ignoreCause(attempt));
  }, Effect.uninterruptible);

  const leave = Effect.suspend(() => {
    const { state } = now();
    const { picked, waiting } = state;
    if (picked !== null && picked.failure !== null) return set({ picked: null });
    const code = waiting?.for === "Connect" && waiting.shows?._tag === "Code" ? waiting : undefined;
    const coming = picked !== null && isPhone(state, picked.wallet) ? picked : undefined;
    const wallet = (code ?? coming)?.wallet;
    if (wallet === undefined) return Effect.void;
    const isGiven = given !== undefined && asked?.id === given && asked.wallet === wallet;
    return isGiven ? Effect.void : connection.cancel;
  });

  const handOver = Effect.sync(() => {
    const { waiting } = now().state;
    if (waiting?.shows?._tag === "Code") given = waiting.id;
  });

  /** Follows the link that opens the app, when there is one. */
  const openLink = Effect.suspend(() => {
    const { shown, state } = now();
    const link = shown?._tag === "Window" ? undefined : shown?.link;
    if (link === undefined || !follow(link)) return Effect.void;
    opened = state.waiting?.id;
    return handOver;
  });

  const move = (chainId: number) =>
    Effect.suspend(() => {
      const { connection: state, waiting } = now().state;
      const account = heldOf(state);
      const chain = chains.all.find(({ id }) => id === chainId);
      if (chain === undefined || account === undefined) return Effect.void;
      const { chainId: from, wallet } = account;
      const asked = going.get(chainId);
      if (asked !== undefined) return set({ moving: asked.moving }, { mover: wallet });
      const mine: Moving = { chainId, failure: null };
      const end = (exit: Ended) =>
        Effect.suspend(() => {
          if (going.get(chainId)?.moving === mine) going.delete(chainId);
          if (now().state.moving !== mine) return Effect.void;
          const failure = failureIn(exit, movingFailure, { reason: "unknown" as const });
          return set({ moving: failure && { ...mine, failure } });
        });
      const attempt = connection
        .switchChain(chain)
        .pipe(
          Effect.onExit((exit) =>
            Effect.andThen(log(`${wallet} did not go to ${chain.name}`, exit), end(exit)),
          ),
        );
      going.set(chainId, { moving: mine, wallet, from });
      isBehind = waiting !== null;
      return Effect.andThen(
        set({ moving: mine }, { mover: wallet }),
        FiberMap.run(moves, chainId, Effect.ignoreCause(attempt)),
      );
    }).pipe(Effect.uninterruptible);

  return {
    pick,
    leave,
    move,
    heard,
    handOver,
    openApp: Effect.suspend(() => {
      const { shown, state } = now();
      const isNew = state.waiting !== null && state.waiting.id !== opened;
      return isNew && shown?._tag !== "Window" && isPressed() ? openLink : Effect.void;
    }),
    openWallet: Effect.suspend(() => {
      const { shown } = now();
      return shown?._tag === "Window" ? shown.open : openLink;
    }),
    settle: Effect.suspend(() => {
      const { moving } = now().state;
      return moving !== null && moving.failure !== null ? set({ moving: null }) : Effect.void;
    }),
    /**
     * The wallet went to a network, or another one is connected: nobody waits for its answer. It may
     * still come for the network that the page shows, when the wallet went elsewhere.
     */
    arrived: Effect.suspend(() => {
      const { connection: state, moving: shown } = now().state;
      const account = heldOf(state);
      const over = [...going].filter(
        ([, { from, moving, wallet }]) =>
          moving !== shown && !(account?.wallet === wallet && account.chainId === from),
      );
      over.forEach(([chainId]) => going.delete(chainId));
      return Effect.forEach(over, ([chainId]) => FiberMap.remove(moves, chainId), {
        discard: true,
      });
    }),
  };
});
