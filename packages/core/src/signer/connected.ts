/**
 * A signer that follows the connection of an app.
 *
 * | The state      | `accounts`                     | Everything else                                                    |
 * | -------------- | ------------------------------ | ------------------------------------------------------------------ |
 * | `connected`    | the state's accounts           | the signer of that wallet, built for its provider                  |
 * | `reconnecting` | the state's accounts           | waits for a running `reconnect`, then as it ended. None runs: next |
 * | anything else  | `SignerError` `"Disconnected"` | `SignerError` `"Disconnected"`                                     |
 */
import { Effect, Layer, Scope, Semaphore } from "effect";
import { Connection, noWallet, type Session } from "../wallets/connection/service.ts";
import { Signer } from "./service.ts";
import { make, type Options } from "./wallet/make.ts";

/**
 * The wallet the app is connected to, whichever it is at the time. The options are those of
 * `Signer.wallet`, for the signer of each wallet.
 */
export const connected = (options?: Options): Layer.Layer<Signer, never, Connection> =>
  Layer.effect(Signer)(
    Effect.gen(function* () {
      const connection = yield* Connection;
      /** The signer of each wallet that was signed with. It lasts as long as the wallet is connected. */
      const built = new WeakMap<Session, Signer["Service"]>();
      const building = yield* Semaphore.make(1);

      /** The signer of the wallet connected now: built once, the first time it is needed. */
      const signer = Effect.flatMap(connection.session, (session) =>
        Effect.suspend(() => {
          const known = built.get(session);
          if (known !== undefined) return Effect.succeed(known);
          // In the scope of the connection: what it listens to goes with the wallet.
          return Scope.provide(make(session.provider, options), session.scope).pipe(
            Effect.tap((made) => Effect.sync(() => built.set(session, made))),
          );
        }).pipe(Semaphore.withPermit(building)),
      );

      return {
        accounts: Effect.flatMap(connection.get, (state) =>
          state.status === "connected" || state.status === "reconnecting"
            ? Effect.succeed(state.accounts)
            : Effect.fail(noWallet()),
        ),
        capabilities: (account, chainId) =>
          Effect.flatMap(signer, (wallet) => wallet.capabilities(account, chainId)),
        submit: (request) => Effect.flatMap(signer, (wallet) => wallet.submit(request)),
        status: (handle) => Effect.flatMap(signer, (wallet) => wallet.status(handle)),
        signMessage: (account, message) =>
          Effect.flatMap(signer, (wallet) => wallet.signMessage(account, message)),
        signTypedData: (account, data) =>
          Effect.flatMap(signer, (wallet) => wallet.signTypedData(account, data)),
        signTransaction: (account, call, fields) =>
          Effect.flatMap(signer, (wallet) => wallet.signTransaction(account, call, fields)),
      };
    }),
  );
