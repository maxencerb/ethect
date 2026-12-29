/**
 * The Safe around the page, as a wallet of the list.
 *
 * ```text
 * the page around is Asking or Safe       [{ id: "safe", name: "Safe", icon, host: true }]
 * Outside                                 []
 *
 * no `cancel`     a page cannot close a window of Safe{Wallet}: a prompt over one would be answered
 *                 for the wrong request, so `provider.ts` refuses it until the first is over
 * its provider    waits for the handshake   for as long as it takes when the browser says that Safe is
 *                                           around. When it does not say who is, SignerError
 *                                           Disconnected once no Safe answered in `timeout`
 *                 getSafeInfo               the Safe it is, asked once: the accounts and the chain
 * ```
 */
import { Effect, Exit, Layer, type Scope, Stream } from "effect";
import * as logos from "../../internal/logos.ts";
import { SignerError } from "../../signer/errors.ts";
import { type Wallet, Wallets } from "../../wallets/service.ts";
import { identity } from "./answers.ts";
import * as Provider from "./provider.ts";
import { type Around, SafeApp } from "./service.ts";

/** The `id` of the Safe in a list of wallets, and in the state of a connection. */
export const id = "safe";

/**
 * The Safe the page is opened in, as a wallet of the list. `Connection.reconnect`, which runs when the
 * page opens, connects it with no click. The list is empty anywhere else.
 *
 * What it sends is a proposal: `Tx.submit` answers when this owner has signed, and `Tx.send` waits
 * for the others, for days if they take days.
 */
export const wallets: Layer.Layer<Wallets, never, SafeApp> = Layer.effect(Wallets)(
  Effect.gen(function* () {
    const app = yield* SafeApp;
    const context = yield* Effect.context<SafeApp | Scope.Scope>();
    // One provider for the page, made again only when it could not be.
    const provider = yield* Effect.cachedWithTTL(
      Effect.provideContext(Effect.flatMap(identity, Provider.make), context),
      (exit) => (Exit.isSuccess(exit) ? "Infinity" : 0),
    );
    const safe: Wallet = {
      id,
      name: "Safe",
      icon: logos.safe,
      host: true,
      provider: Effect.mapError(
        provider,
        ({ message }) => new SignerError({ reason: { _tag: "Disconnected" }, message }),
      ),
    };
    const listed = (around: Around): ReadonlyArray<Wallet> =>
      around._tag === "Outside" ? [] : [safe];
    return {
      get: Effect.map(app.around, listed),
      changes: app.changes.pipe(Stream.map(listed), Stream.changes),
    };
  }),
);
