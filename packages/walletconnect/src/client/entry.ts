/**
 * One wallet of a list, over the sessions that are its own: those made for its app, or those made
 * for none. See `wallets.ts` for what it answers.
 *
 * Two of them share the service and nothing else: the code, the session and the end of one are no
 * matter of the other.
 */
import {
  Cause,
  type Context,
  Effect,
  Exit,
  Fiber,
  Option,
  type Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import type * as Eip1193 from "@ethect/core/Eip1193";
import type * as Wallets from "@ethect/core/Wallets";
import { noted } from "../protocol/noted.ts";
import { quantity } from "../protocol/quantity.ts";
import * as Read from "../protocol/read.ts";
import type { App } from "./app.ts";
import { link, requestLink } from "./link.ts";
import { codes, failure, make as provided, type Rejection, unsent } from "./provider.ts";
import type { Session, WalletConnect } from "./service.ts";
import { asked } from "./session.ts";

/** What the list shows of it while there is no session. */
export type Face = Pick<Wallets.Wallet, "id" | "name" | "icon" | "kind" | "get">;

export interface Entry {
  /** What the list has while there is no session. */
  readonly wallet: Wallets.Wallet;
  /** Takes the sessions there are now, and gives the one it speaks for. */
  readonly pick: (sessions: ReadonlyArray<Session>) => Effect.Effect<Session | undefined>;
}

/** What the wallets of one list are made with. */
export interface Source {
  readonly service: WalletConnect["Service"];
  readonly context: Context.Context<never>;
  /** Where a code waits for its wallet, whoever of those who asked is gone. */
  readonly scope: Scope.Scope;
  /** Puts a wallet in the list, in the place of the one that has its id. */
  readonly show: (wallet: Wallets.Wallet) => Effect.Effect<void>;
}

/** The events of a session, which the wallet of the list says in its place. */
const EVENTS = ["accountsChanged", "chainChanged", "disconnect", "message"];

/**
 * Whether the wallet that scanned the code is the one that was picked. Each says its name in its own
 * way: "MetaMask Wallet" is MetaMask. One that says none is taken for it.
 */
const isPicked = (app: App | undefined, { name }: Session["peer"]): boolean =>
  name.trim() === "" || (app !== undefined && name.toLowerCase().includes(app.name.toLowerCase()));

export const make = Effect.fnUntraced(function* (
  face: Face,
  app: App | undefined,
  { context, scope, service, show }: Source,
): Effect.fn.Return<Entry> {
  /** The session it speaks for: the same one for as long as it is there. */
  const used = yield* SubscriptionRef.make<Session | undefined>(undefined);
  const own = (sessions: ReadonlyArray<Session>) =>
    sessions.filter((session) => session.app?.id === app?.id);
  /** Those of them whose wallet can be asked: with none, whoever connects is shown a code. */
  const speaking = (sessions: ReadonlyArray<Session>) =>
    Effect.filter(own(sessions), (session) => asked.get(session)?.speaks ?? Effect.succeed(true));

  // --- a code -------------------------------------------------------------------------------

  const pair = Effect.gen(function* () {
    const { approval } = yield* service.connect(app === undefined ? {} : { app });
    return yield* approval;
  }).pipe(
    Effect.mapError((error) =>
      error._tag === "SignerRejected"
        ? { code: codes.rejected, message: error.message }
        : failure(error),
    ),
  );

  /**
   * Those who ask for accounts wait for one code together, from before it is there: the store is
   * read first. What gives it up gives them all up, and whoever asks next waits for another one.
   */
  interface Round {
    /** The programs among them: they are interrupted, and nothing fails. */
    readonly askers: Set<Fiber.Fiber<unknown, unknown>>;
    pairing?: Fiber.Fiber<Session, Rejection>;
  }
  let round: Round = { askers: new Set() };
  const paired = Effect.fnUntraced(function* (mine: Round) {
    if (mine.pairing === undefined && mine === round) {
      mine.pairing = yield* Effect.forkIn(pair, scope);
      // said by the fiber, and not by what it runs: one that is given up at once runs nothing
      mine.pairing.addObserver(() => {
        if (round === mine) round = { askers: new Set() };
      });
    }
    const exit = mine.pairing === undefined ? Exit.interrupt() : yield* Fiber.await(mine.pairing);
    if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) {
      for (const asker of mine.askers) asker.interruptUnsafe();
      return yield* Effect.fail({
        code: codes.rejected,
        message: "The code was closed before a wallet approved",
      });
    }
    return yield* exit;
  });
  const unpaired = Effect.suspend(() => {
    const { pairing } = round;
    round = { askers: new Set() };
    return pairing === undefined ? Effect.void : Fiber.interrupt(pairing);
  });

  // --- the provider -------------------------------------------------------------------------

  const { emit, provider } = provided(context, (method, params) =>
    Effect.gen(function* () {
      // before the store is read: a payment made for one chain must not leave for another
      const before = SubscriptionRef.getUnsafe(used);
      const chainId = before && asked.get(before)?.chain();
      const mine = round;
      const known = yield* Effect.flatMap(
        Effect.mapError(service.sessions, (error) => failure(error)),
        pick,
      );
      if (known === undefined) {
        if (method === "eth_accounts") return [];
        const [first] = service.chains;
        if (method === "eth_chainId" && first !== undefined) return quantity(first.id);
        if (method !== "eth_requestAccounts") {
          return yield* Effect.fail({
            code: codes.disconnected,
            message: `No wallet is connected: eth_requestAccounts shows a code, and ${method} is for the wallet that scans it`,
            data: unsent,
          });
        }
      }
      const session = known ?? (yield* paired(mine));
      const ours = asked.get(session);
      if (ours !== undefined) return yield* ours.ask(method, params, chainId);
      return yield* Effect.tryPromise({
        try: () => session.request({ method, params }),
        catch: (error) => error as Rejection,
      });
    }),
  );
  const request: Eip1193.Provider["request"] = (args) => {
    // a script that is no program of Effect has no fiber, and is refused in its place
    const asker = args.method === "eth_requestAccounts" ? Fiber.getCurrent() : undefined;
    if (asker === undefined) return provider.request(args);
    const { askers } = round;
    askers.add(asker);
    return provider.request(args).finally(() => askers.delete(asker));
  };

  // --- what the page shows for it -----------------------------------------------------------

  /**
   * What the links of the app begin with. An app may come from a store, or from a list that somebody else
   * wrote, and there is a key in the link of a code.
   */
  const begins = Read.appLink({ universal: app?.link });

  /** The link to what waits in the app of the phone, when something does and an app can be opened. */
  const waiting = (session: Session | undefined): Stream.Stream<string | undefined> => {
    const prompts = session && asked.get(session)?.prompts;
    const opens =
      session &&
      (app !== undefined && isPicked(app, session.peer)
        ? begins
        : Read.appLink(session.peer.redirect));
    if (prompts === undefined || opens === undefined) return Stream.make(undefined);
    return Stream.map(SubscriptionRef.changes(prompts), (ids) => {
      const last = ids.at(-1);
      return last === undefined ? undefined : requestLink(opens, last, session!.topic);
    });
  };

  const shows = Stream.zipLatestWith(
    service.codes,
    Stream.switchMap(SubscriptionRef.changes(used), waiting),
    (all, request): Option.Option<Wallets.Shown> => {
      const code = all.findLast(({ app: of }) => of?.id === app?.id);
      if (code !== undefined) {
        const { cancel, uri } = code;
        const opens = begins === undefined ? {} : { link: link(begins, uri) };
        return Option.some({ _tag: "Code", uri, cancel, ...opens });
      }
      return request === undefined ? Option.none() : Option.some({ _tag: "App", link: request });
    },
  ).pipe(Stream.changes);

  // --- the wallet of the list ---------------------------------------------------------------

  const wallet: Wallets.Wallet = {
    ...face,
    shows,
    provider: Effect.succeed({ ...provider, request }),
    cancel: unpaired,
    disconnect: unpaired.pipe(
      Effect.andThen(service.sessions),
      Effect.flatMap((sessions) =>
        Effect.forEach(own(sessions), ({ disconnect }) => disconnect, {
          concurrency: "unbounded",
          discard: true,
        }),
      ),
      noted,
    ),
  };

  /**
   * It keeps its own name and icon, or has those of the wallet that scanned the code in place of the
   * app that was picked. What a wallet says of itself was read for what a page can show: see
   * `Read.metadata`.
   */
  const faced = ({ peer }: Session): Wallets.Wallet => {
    if (isPicked(app, peer)) return wallet;
    const { get: _get, icon: _icon, ...rest } = wallet;
    const [icon] = peer.icons;
    return { ...rest, name: peer.name, ...(icon === undefined ? {} : { icon }) };
  };

  /** The one it speaks for, for as long as it is there. Then the latest. */
  const pick = Effect.fnUntraced(function* (sessions: ReadonlyArray<Session>) {
    const all = yield* speaking(sessions);
    return yield* Effect.flatten(
      SubscriptionRef.modify(used, (now) => {
        const next = now !== undefined && all.includes(now) ? now : all[0];
        if (next === now) return [Effect.succeed(next), next];
        // the one before is over: it has nothing more to say
        for (const event of EVENTS) next?.on(event, (payload) => emit(event, payload));
        return [Effect.as(show(next === undefined ? wallet : faced(next)), next), next];
      }),
    );
  });

  return { wallet, pick };
});
