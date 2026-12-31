/**
 * A signer that follows the connection of an app.
 *
 * | The state          | `accounts`                     | Everything else                                   |
 * | ------------------ | ------------------------------ | ------------------------------------------------- |
 * | `Connected`        | the state's accounts           | the signer of that wallet, built for its provider |
 * | `Reconnecting`     | the state's accounts           | as below                                          |
 * | a `reconnect` runs | waits for it, then as it ended | the same                                          |
 * | the user connects  | `SignerError` `Disconnected`   | the same. The wallet that is still connected      |
 * | another wallet     |                                | says what became of what it sent: `status`        |
 * | anything else      | `SignerError` `Disconnected`   | `SignerError` `Disconnected`                      |
 *
 * The wallet is asked to sign or to send for an account of the state only. Its user may have
 * changed account since a program read `accounts`, and some wallets do not read the `from` of a
 * request: they would sign with the account they are on. The account is looked at when the program
 * asks, and again right before the prompt: a request waits for its turn, and for the wallet to
 * change chain.
 */
import { Effect, Layer, Scope, Semaphore } from "effect";
import { asking, own } from "../internal/limit.ts";
import type { Address } from "../primitives/Address.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { isOpen } from "../wallets/connection/kept.ts";
import { Connection, noWallet, type Session } from "../wallets/connection/service.ts";
import { SignerError } from "./errors.ts";
import { both, type Sender, Signer } from "./service.ts";
import type { WalletOptions } from "./Signer.ts";
import { delegates } from "./undelegated.ts";
import { make, signer } from "./wallet/make.ts";

/** What asking for an account that the wallet does not share fails with. The wallet is not asked. */
const notShared = (account: Address, accounts: ReadonlyArray<Address>) =>
  new SignerError({
    reason: { _tag: "Unauthorized" },
    message: `The wallet is connected with ${accounts.join(", ")}, and this is for ${account}: its user changed account, or never shared that one`,
  });

/**
 * What a signer that follows the connection is made of: its accounts, those of the state, and
 * what `build` makes for the wallet connected now. That is built once per wallet, the first
 * time it is needed, in the scope of the connection: what it listens to goes with the wallet.
 * The connection is told each chain that wallet answers with, for a wallet that says no
 * `chainChanged` when a signature moves it.
 */
const following = <A>(
  build: (
    provider: Eip1193.Provider,
    followed: Parameters<typeof make>[2],
  ) => Effect.Effect<A, never, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const connection = yield* Connection;
    const accountsOr = <E, R>(otherwise: Effect.Effect<ReadonlyArray<Address>, E, R>) =>
      Effect.flatMap(connection.get, (state) =>
        state._tag === "Connected" || state._tag === "Reconnecting"
          ? Effect.succeed(state.accounts)
          : otherwise,
      );
    const accounts = accountsOr(
      Effect.andThen(connection.session, accountsOr(Effect.fail(noWallet()))),
    );
    const shares = (account: Address) =>
      Effect.flatMap(accounts, (shared) =>
        shared.includes(account) ? Effect.void : Effect.fail(notShared(account, shared)),
      );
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
        return Scope.provide(build(session.provider, { told, shares }), session.scope).pipe(
          Effect.tap((made) => Effect.sync(() => built.set(session, made))),
        );
      }).pipe(Semaphore.withPermit(building));
    const current = Effect.flatMap(connection.session, of);
    /** The wallet to sign with as `account`. */
    const as = (account: Address) => Effect.tap(current, () => shares(account));
    return { accounts, current, as, still: Effect.flatMap(connection.openSession, of) };
  });

/**
 * Layer: the wallet the app is connected to, whichever it is at the time. It signs and sends.
 *
 * It asks the wallet to change chain by itself, before a signature for another chain than the one
 * the wallet is on. With `onWrongChain: "fail"` it never does. The options are those of
 * `Signer.wallet`, for the signer of each wallet.
 */
export const connected = (
  options?: WalletOptions,
): Layer.Layer<Signer | Sender, never, Connection> =>
  both(
    Effect.map(
      following((provider, followed) => make(provider, options, followed)),
      ({ accounts, current, as, still }) => ({
        signer: {
          accounts,
          signMessage: (account, message) =>
            Effect.flatMap(as(account), ({ signer }) => signer.signMessage(account, message)),
          signTypedData: (account, data) =>
            Effect.flatMap(as(account), ({ signer }) => signer.signTypedData(account, data)),
        },
        sender: {
          accounts,
          capabilities: (account, chainId) =>
            Effect.flatMap(current, ({ sender }) => sender.capabilities(account, chainId)),
          delegates: (account) =>
            Effect.flatMap(as(account), ({ sender }) => delegates(sender, account)),
          // the wallet may have to be found first, and nothing is asked of it before
          submit: own((request) =>
            Effect.flatMap(as(request.from), ({ sender }) => asking(sender, "submit", request)),
          ),
          replace: (request) => Effect.flatMap(current, ({ sender }) => sender.replace(request)),
          status: (handle) => Effect.flatMap(still, ({ sender }) => sender.status(handle)),
          signTransaction: (account, call, fields) =>
            Effect.flatMap(as(account), ({ sender }) =>
              sender.signTransaction(account, call, fields),
            ),
        },
      }),
    ),
  );

/**
 * The `Signer` alone of the wallet the app is connected to: it signs messages and typed data,
 * and sends nothing. `SignOnly.connected` is this.
 */
export const signing = (
  options?: Pick<WalletOptions, "onWrongChain">,
): Layer.Layer<Signer, never, Connection> =>
  Layer.effect(Signer)(
    Effect.map(
      following((provider, followed) => signer(provider, options, followed)),
      ({ accounts, as }) => ({
        accounts,
        signMessage: (account, message) =>
          Effect.flatMap(as(account), (signer) => signer.signMessage(account, message)),
        signTypedData: (account, data) =>
          Effect.flatMap(as(account), (signer) => signer.signTypedData(account, data)),
      }),
    ),
  );
