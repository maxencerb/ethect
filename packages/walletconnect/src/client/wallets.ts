/**
 * WalletConnect as one wallet of a list, for `Connection` to connect as any other:
 *
 * ```text
 * eth_requestAccounts   the session there is. With none, a code: `pairing` has it, for the page to
 *                       show, and the request waits for the wallet that scans it
 * eth_accounts          the session there is, those of earlier visits included. With none, no account
 * anything else         the session's
 * disconnect            the code is given up, if one is shown. Every session of the app ends, and the
 *                       wallets are told
 * ```
 */
import { Cause, Effect, Exit, Fiber, Layer, Stream } from "effect";
import type * as Eip1193 from "@ethect/core/Eip1193";
import * as Wallets from "@ethect/core/Wallets";
import { codes, listeners, ProviderError } from "./provider.ts";
import { type ConnectOptions, type Session, WalletConnect } from "./service.ts";

/** The events of a session, which the wallet of the list says in its place. */
const EVENTS = ["accountsChanged", "chainChanged", "disconnect", "message"];

const make = (options: ConnectOptions) =>
  Effect.gen(function* () {
    const service = yield* WalletConnect;
    const context = yield* Effect.context<never>();
    const scope = yield* Effect.scope;
    const { emit, on, removeListener } = listeners();
    const says = EVENTS.map(
      (event) => [event, (payload: unknown) => emit(event, payload)] as const,
    );

    /** The session this wallet speaks for. */
    let used: Session | undefined;
    const use = (session: Session | undefined) => {
      if (session === used) return;
      for (const [event, listener] of says) used?.removeListener(event, listener);
      used = session;
      for (const [event, listener] of says) used?.on(event, listener);
    };

    const failed = ({ message }: { readonly message: string }) =>
      new ProviderError(codes.internal, message);

    const kept = service.sessions.pipe(
      Effect.map((sessions) => {
        const [latest] = sessions;
        const next = used !== undefined && sessions.includes(used) ? used : latest;
        use(next);
        return next;
      }),
      Effect.mapError(failed),
    );

    const pair = Effect.gen(function* () {
      const { approval } = yield* service.connect(options);
      use(yield* approval);
    }).pipe(
      Effect.mapError((error) =>
        error._tag === "SignerRejected"
          ? new ProviderError(codes.rejected, error.message)
          : failed(error),
      ),
    );

    /** The code that is shown: whoever asks for accounts meanwhile waits for the same wallet. */
    let pairing: Fiber.Fiber<void, ProviderError> | undefined;
    const paired = Effect.gen(function* () {
      pairing ??= yield* Effect.forkIn(
        Effect.ensuring(
          pair,
          Effect.sync(() => (pairing = undefined)),
        ),
        scope,
      );
      const exit = yield* Fiber.await(pairing);
      return Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
        ? yield* Effect.fail(new ProviderError(codes.rejected, "The app gave up the connection"))
        : yield* exit;
    });
    const unpaired = Effect.suspend(() =>
      pairing === undefined ? Effect.void : Fiber.interrupt(pairing),
    );

    const answer = (request: {
      readonly method: string;
      readonly params?: unknown;
    }): Effect.Effect<unknown, unknown> =>
      Effect.gen(function* () {
        const { method } = request;
        if ((yield* kept) === undefined) {
          if (method === "eth_accounts") return [];
          if (method === "eth_chainId") return `0x${options.chains[0].id.toString(16)}`;
          if (method !== "eth_requestAccounts") {
            return yield* Effect.fail(
              new ProviderError(
                codes.disconnected,
                `No wallet is connected: eth_requestAccounts shows a code, and ${method} is for the wallet that scans it`,
              ),
            );
          }
          yield* paired;
        }
        const session = used!;
        return yield* Effect.tryPromise({
          try: () => session.request(request),
          catch: (error) => error,
        });
      });

    const provider: Eip1193.Provider = {
      request: (request) =>
        Effect.runPromiseExitWith(context)(answer(request)).then((exit) => {
          if (Exit.isSuccess(exit)) return exit.value;
          throw Cause.squash(exit.cause);
        }),
      on,
      removeListener,
    };

    const wallet: Wallets.Wallet = {
      id: "walletConnect",
      name: "WalletConnect",
      provider: Effect.succeed(provider),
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
    return { get: Effect.succeed([wallet]), changes: Stream.make([wallet]) };
  });

/**
 * WalletConnect as a wallet of the list, beside those of the browser:
 * `Wallets.all(Wallets.browser, WalletConnect.wallets({ chains: [mainnet, base] }))`. While it
 * connects, the code to show is in `WalletConnect.pairing`.
 */
export const wallets = (
  options: ConnectOptions,
): Layer.Layer<Wallets.Wallets, never, WalletConnect> =>
  Layer.effect(Wallets.Wallets)(make(options));
