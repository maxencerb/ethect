/**
 * A signer that follows the connection of an app.
 *
 * | The state          | `accounts`                     | Everything else                                   |
 * | ------------------ | ------------------------------ | ------------------------------------------------- |
 * | `connected`        | the state's accounts           | the signer of that wallet, built for its provider |
 * | `reconnecting`     | the state's accounts           | as below                                          |
 * | a `reconnect` runs | waits for it, then as it ended | the same                                          |
 * | the user connects  | `SignerError` `Disconnected`   | the same. The wallet that is still connected      |
 * | another wallet     |                                | says what became of what it sent: `status`        |
 * | anything else      | `SignerError` `Disconnected`   | `SignerError` `Disconnected`                      |
 */
import { Effect, Layer, Scope, Semaphore } from "effect";
import { leaves } from "../internal/limit.ts";
import type { Address } from "../primitives/Address.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { isOpen } from "../wallets/connection/kept.ts";
import { Connection, noWallet, type Session } from "../wallets/connection/service.ts";
import { both, type Sender, Signer } from "./service.ts";
import type { WalletOptions } from "./Signer.ts";
import type { Told } from "./wallet/chain.ts";
import { make, signer } from "./wallet/make.ts";

/**
 * What a signer that follows the connection is made of: its accounts, those of the state, and
 * what `build` makes for the wallet connected now. That is built once per wallet, the first
 * time it is needed, in the scope of the connection: what it listens to goes with the wallet.
 * The connection is told each chain that wallet answers with, for a wallet that says no
 * `chainChanged` when a signature moves it.
 */
const following = <A>(
  build: (provider: Eip1193.Provider, told?: Told) => Effect.Effect<A, never, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const connection = yield* Connection;
    /**
     * What was built for each wallet that was signed with. It lasts as long as the wallet is
     * connected.
     */
    const built = new WeakMap<Session, A>();
    const building = yield* Semaphore.make(1);
    const of = (session: Session): Effect.Effect<A> =>
      Effect.suspend(() => {
        const known = built.get(session);
        if (known !== undefined) return Effect.succeed(known);
        const told = isOpen(session) ? session.answered : undefined;
        return Scope.provide(build(session.provider, told), session.scope).pipe(
          Effect.tap((made) => Effect.sync(() => built.set(session, made))),
        );
      }).pipe(Semaphore.withPermit(building));
    const current = Effect.flatMap(connection.session, of);
    const accountsOr = <E, R>(otherwise: Effect.Effect<ReadonlyArray<Address>, E, R>) =>
      Effect.flatMap(connection.get, (state) =>
        state.status === "connected" || state.status === "reconnecting"
          ? Effect.succeed(state.accounts)
          : otherwise,
      );
    const accounts = accountsOr(
      Effect.andThen(connection.session, accountsOr(Effect.fail(noWallet()))),
    );
    return { accounts, current, still: Effect.flatMap(connection.openSession, of) };
  });

/**
 * Layer: the wallet the app is connected to, whichever it is at the time. It signs and sends. The
 * options are those of `Signer.wallet`, for the signer of each wallet.
 */
export const connected = (
  options?: WalletOptions,
): Layer.Layer<Signer | Sender, never, Connection> =>
  both(
    Effect.map(
      following((provider, told) => make(provider, options, told)),
      ({ accounts, current, still }) => ({
        signer: {
          accounts,
          signMessage: (account, message) =>
            Effect.flatMap(current, ({ signer }) => signer.signMessage(account, message)),
          signTypedData: (account, data) =>
            Effect.flatMap(current, ({ signer }) => signer.signTypedData(account, data)),
        },
        sender: {
          accounts,
          capabilities: (account, chainId) =>
            Effect.flatMap(current, ({ sender }) => sender.capabilities(account, chainId)),
          submit: (request) =>
            Effect.andThen(
              // the wallet may have to be found first, and nothing is asked of it before
              leaves("nothing"),
              Effect.flatMap(current, ({ sender }) => sender.submit(request)),
            ),
          replace: (request) => Effect.flatMap(current, ({ sender }) => sender.replace(request)),
          status: (handle) => Effect.flatMap(still, ({ sender }) => sender.status(handle)),
          signTransaction: (account, call, fields) =>
            Effect.flatMap(current, ({ sender }) => sender.signTransaction(account, call, fields)),
        },
      }),
    ),
  );

/**
 * The `Signer` alone of the wallet the app is connected to: it signs messages and typed data,
 * and sends nothing. `Signing.connected` is this.
 */
export const signing = (
  options?: Pick<WalletOptions, "onWrongChain">,
): Layer.Layer<Signer, never, Connection> =>
  Layer.effect(Signer)(
    Effect.map(
      following((provider, told) => signer(provider, options, told)),
      ({ accounts, current }) => ({
        accounts,
        signMessage: (account, message) =>
          Effect.flatMap(current, (signer) => signer.signMessage(account, message)),
        signTypedData: (account, data) =>
          Effect.flatMap(current, (signer) => signer.signTypedData(account, data)),
      }),
    ),
  );
