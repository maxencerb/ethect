/**
 * WalletConnect as one wallet of a list, for `Connection` to connect as any other:
 *
 * ```text
 * eth_requestAccounts   the session there is. With none, a code: `code` has it, for the page to
 *                       show, and the request waits for the wallet that scans it
 * eth_accounts          the session there is, those of earlier visits included. With none, no account
 * anything else         the session's
 * name, icon            those of the wallet of the session. With none, WalletConnect
 * cancel                the code is given up: another wallet was picked. The sessions stay
 * disconnect            the code is given up, if one is shown. Every session of the app ends, and the
 *                       wallets are told
 *
 * a code given up       a program that asked for accounts is interrupted, and nothing fails. A script
 *                       that asked with a promise is refused, 4001
 * ```
 */
import { Cause, Effect, Exit, Fiber, Layer, Stream, SubscriptionRef } from "effect";
import type * as Eip1193 from "@ethect/core/Eip1193";
import * as Wallets from "@ethect/core/Wallets";
import { codes, failure, make as provided, type Rejection, unsent } from "./provider.ts";
import { type Session, WalletConnect } from "./service.ts";
import { asked } from "./session.ts";

/** The events of a session, which the wallet of the list says in its place. */
const EVENTS = ["accountsChanged", "chainChanged", "disconnect", "message"];

/**
 * The name and the icon of the phone's wallet, which the person knows it by. What a wallet says of
 * itself was read for what a page can show: see `Read.metadata`.
 */
const faceOf = ({ peer }: Session): Pick<Wallets.Wallet, "name" | "icon"> => {
  const [icon] = peer.icons;
  return {
    name: peer.name.trim() === "" ? "WalletConnect" : peer.name,
    ...(icon === undefined ? {} : { icon }),
  };
};

const make = Effect.gen(function* () {
  const service = yield* WalletConnect;
  const context = yield* Effect.context<never>();
  const scope = yield* Effect.scope;

  // --- a code -------------------------------------------------------------------------------

  const pair = Effect.gen(function* () {
    const { approval } = yield* service.connect();
    return yield* approval;
  }).pipe(
    Effect.mapError((error) =>
      error._tag === "SignerRejected"
        ? { code: codes.rejected, message: error.message }
        : failure(error),
    ),
  );

  /** The code that is shown: whoever asks for accounts meanwhile waits for the same wallet. */
  let pairing: Fiber.Fiber<Session, Rejection> | undefined;
  const paired = Effect.gen(function* () {
    pairing ??= yield* Effect.forkIn(
      Effect.ensuring(
        pair,
        Effect.sync(() => (pairing = undefined)),
      ),
      scope,
    );
    const exit = yield* Fiber.await(pairing);
    if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) {
      for (const asker of askers) asker.interruptUnsafe();
      return yield* Effect.fail({
        code: codes.rejected,
        message: "The code was closed before a wallet approved",
      });
    }
    return yield* exit;
  });
  const unpaired = Effect.suspend(() =>
    pairing === undefined ? Effect.void : Fiber.interrupt(pairing),
  );

  // --- the provider -------------------------------------------------------------------------

  /**
   * The programs that wait for accounts: what gives a code up interrupts them, and nothing fails.
   */
  const askers = new Set<Fiber.Fiber<unknown, unknown>>();

  const { emit, provider } = provided(context, (method, params) =>
    Effect.gen(function* () {
      // before the store is read: a payment made for one chain must not leave for another
      const chainId = used && asked.get(used)?.chain();
      const known = yield* Effect.flatMap(
        Effect.mapError(service.sessions, (error) => failure(error)),
        pick,
      );
      if (known === undefined) {
        if (method === "eth_accounts") return [];
        if (method === "eth_chainId") return `0x${service.chains[0].id.toString(16)}`;
        if (method !== "eth_requestAccounts") {
          return yield* Effect.fail({
            code: codes.disconnected,
            message: `No wallet is connected: eth_requestAccounts shows a code, and ${method} is for the wallet that scans it`,
            data: unsent,
          });
        }
      }
      const session = known ?? (yield* paired);
      const own = asked.get(session);
      if (own !== undefined) return yield* own.ask(method, params, chainId);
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
    askers.add(asker);
    return provider.request(args).finally(() => askers.delete(asker));
  };

  // --- the wallet of the list ---------------------------------------------------------------

  const wallet: Wallets.Wallet = {
    id,
    name: "WalletConnect",
    provider: Effect.succeed({ ...provider, request }),
    cancel: unpaired,
    disconnect: unpaired.pipe(
      Effect.andThen(service.sessions),
      Effect.flatMap((sessions) =>
        Effect.forEach(sessions, ({ disconnect }) => disconnect, {
          concurrency: "unbounded",
          discard: true,
        }),
      ),
      Effect.catch((error) => Effect.logWarning(error.message, error)),
    ),
  };

  // --- the session it speaks for ------------------------------------------------------------

  const list = yield* SubscriptionRef.make<ReadonlyArray<Wallets.Wallet>>([wallet]);
  let used: Session | undefined;

  /** The one it speaks for, for as long as it is there. Then the latest. */
  const pick = (sessions: ReadonlyArray<Session>): Effect.Effect<Session | undefined> =>
    Effect.suspend(() => {
      const next = used !== undefined && sessions.includes(used) ? used : sessions[0];
      if (next === used) return Effect.succeed(next);
      used = next;
      // the one before is over: it has nothing more to say
      for (const event of EVENTS) next?.on(event, (payload) => emit(event, payload));
      return Effect.as(
        SubscriptionRef.set(list, [next === undefined ? wallet : { ...wallet, ...faceOf(next) }]),
        next,
      );
    });

  // Followed here, and not asked of the store by whoever reads the list: a store that is slow keeps
  // no other wallet of the page waiting.
  yield* Effect.forkScoped(Stream.runForEach(service.changes, pick), { startImmediately: true });
  return { get: SubscriptionRef.get(list), changes: SubscriptionRef.changes(list) };
});

/** The `id` of WalletConnect in a list of wallets, and in the state of a connection. */
export const id = "walletConnect";

/**
 * WalletConnect as a wallet of the list, beside those of the browser:
 * `Wallets.all([Wallets.browser, WalletConnect.wallets])`. While it connects, the code to show is in
 * `WalletConnect.code`. While there is a session, it has the name and the icon of the phone's
 * wallet.
 */
export const wallets: Layer.Layer<Wallets.Wallets, never, WalletConnect> = Layer.effect(
  Wallets.Wallets,
)(make);
