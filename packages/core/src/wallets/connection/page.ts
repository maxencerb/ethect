/**
 * The wallets of a page in one layer. It is three of the library, and nothing more:
 *
 * ```text
 * Signer.connected(options)                  signs and sends with the connected wallet
 *   or SignOnly.connected(options)           signs with it, for `SignOnly.page`
 *   Connection.remembered(remember)          which wallet is connected, also after a reload
 *   or Connection.layer() with `false`       which one is, until the page closes
 *     wallets                                which wallets there are
 * ```
 */
import { type Duration, Layer } from "effect";
import { connected } from "../../signer/connected.ts";
import type { Sender, Signer } from "../../signer/service.ts";
import type { WalletOptions } from "../../signer/Signer.ts";
import type { CookieOptions } from "../Connection.ts";
import type { Wallets } from "../service.ts";
import { layer } from "./layer.ts";
import { remembered } from "./remembered.ts";
import type { Connection } from "./service.ts";

/** The connection of a page over its wallets, and the wallets. */
export const connecting = <E, R>({
  reconnectTimeout,
  remember = true,
  wallets,
}: {
  readonly wallets: Layer.Layer<Wallets, E, R>;
  readonly remember?: boolean | CookieOptions;
  readonly reconnectTimeout?: Duration.Input;
}): Layer.Layer<Connection | Wallets, E, R> => {
  const waits = reconnectTimeout === undefined ? {} : { reconnectTimeout };
  const connection =
    remember === false
      ? layer(waits)
      : remembered({ ...(remember === true ? undefined : remember), ...waits });
  return Layer.provideMerge(connection, wallets);
};

/**
 * Layer: the wallets of a page. It lists them, connects the one the user picks, and signs and sends
 * with it. A cookie remembers that wallet for a year, and it is asked again when the page opens,
 * without a prompt. A wallet the page runs inside may prompt then. `remember: false` does neither.
 *
 * Every wallet of the page goes in `wallets`, with `Wallets.all` for several sources: one in a layer
 * beside this one is not found again at the next visit.
 *
 * ```ts
 * const App = Layer.merge(
 *   Connection.page({ wallets: Wallets.browser }),
 *   Transport.layer(mainnet.pipe(Transport.http(url))).pipe(Layer.provide(FetchHttpClient.layer)),
 * );
 * ```
 *
 * It is `Signer.connected`, `Connection.remembered` and the wallets, and gives all of them.
 */
export const page = <E = never, R = never>(
  options: WalletOptions & {
    /** Which wallets there are: `Wallets.browser`, or several sources with `Wallets.all`. */
    readonly wallets: Layer.Layer<Wallets, E, R>;
    /**
     * Whether the page finds its wallet again at the next visit. Default `true`: a cookie holds it
     * for a year, and `Connection.reconnect` runs once as the page opens. Give the options of the
     * cookie to change it. With `false` there is no cookie, and nothing is asked until a click.
     */
    readonly remember?: boolean | CookieOptions;
    /**
     * How long the wallet of the last visit is waited for: to show up, then to answer. Default 2
     * seconds.
     */
    readonly reconnectTimeout?: Duration.Input;
  },
): Layer.Layer<Signer | Sender | Connection | Wallets, E, R> =>
  Layer.provideMerge(connected(options), connecting(options));
