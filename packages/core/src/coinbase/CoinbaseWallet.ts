/**
 * Coinbase Wallet with a passkey: the wallet at keys.coinbase.com, in a popup the page opens.
 * The person signs there with their passkey. The app holds no signing key.
 *
 * It is an EIP-1193 provider like that of a browser wallet: `wallets` puts it in the list, and
 * `Connection`, `Signer` and `Tx` do not know which one it is.
 *
 * ```text
 * connecting, signing, sending   the popup: a request sealed with keys of this page and of the wallet
 * the account, its chain         the page, from the store: a reload opens nothing
 * reads, the status of a batch   the node the wallet named for the chain, with the `HttpClient`
 * ```
 */
import { Context, type Duration, Effect, Layer, Option, Stream } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type * as Chain from "../chain/Chain.ts";
import { inApp } from "../internal/coinbaseApp.ts";
import * as logos from "../internal/logos.ts";
import { Chains } from "../transport/chains.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { named } from "../transport/url.ts";
import { of } from "../wallets/sources.ts";
import type * as Wallets from "../wallets/Wallets.ts";
import * as Popup from "./Popup.ts";
import * as Provider from "./provider.ts";
import * as Windows from "./windows.ts";

/** What the wallet is told of the app, and where it is. */
export interface Options {
  /** What the wallet shows of the app. */
  readonly metadata: {
    readonly name: string;
    /** The first one is shown. Left out: the wallet shows none. */
    readonly icons?: ReadonlyArray<string>;
  };
  /**
   * The chains of the app. The account starts on the first one. `layer` and `onPopup` take those of
   * `Transport.chains` when they are given none.
   */
  readonly chains: readonly [Chain.Chain, ...ReadonlyArray<Chain.Chain>];
  /**
   * Where the wallet is, over https: whoever is between could answer in its place. Only one on
   * localhost may do without. Default: `https://keys.coinbase.com/connect`.
   */
  readonly url?: string;
  /**
   * How long the popup may take to load before the request fails. Default: 30 seconds.
   * An invalid duration fails the request before the popup opens.
   */
  readonly loadTimeout?: Duration.Input;
}

/** A request whose popup the browser refused to open. */
export interface Blocked {
  /** The method that waits: `"eth_requestAccounts"`, `"wallet_sendCalls"`. */
  readonly method: string;
  /**
   * Why no popup opened, for the person who reads the page. It changes when `open` is refused in a
   * click too: the browser blocks the popups of the page, or the frame the page is in does.
   */
  readonly message: string;
  /** Opens the popup. Run it from a click, and the request goes on. */
  readonly open: Effect.Effect<void>;
  /** Gives the request up: whoever waits for it gets `Signer.Rejected`. */
  readonly cancel: Effect.Effect<void>;
}

/** The wallet at keys.coinbase.com, as this page talks to it. */
export class CoinbaseWallet extends Context.Service<
  CoinbaseWallet,
  {
    readonly provider: Eip1193.Provider;
    /** The request that waits for a click now, and none when no request does. */
    readonly blocked: Stream.Stream<Option.Option<Blocked>>;
    /** Drops the keys and the account. The wallet is not told: it has no message for it. */
    readonly disconnect: Effect.Effect<void>;
    /**
     * Gives up the connection the user is asked for, or the signature of a message: its popup
     * closes, or it stops waiting for a click. An account that is connected stays, and so does the
     * popup when a transaction waits in it. With nothing asked for it does nothing.
     */
    readonly cancel: Effect.Effect<void>;
    /**
     * Whether `wallets` lists it. Not where the `Popup` opens nothing, on a server, and not in the
     * browser of Coinbase's own app: `Wallets.browser` has that wallet, as the host of the page.
     */
    readonly listed: boolean;
  }
>()("@ethect/core/coinbase/CoinbaseWallet") {}

/** With no `chains`, it needs those of the app: the signature that leaves them out says so. */
const made = ({
  chains,
  loadTimeout = "30 seconds",
  metadata,
  url = "https://keys.coinbase.com/connect",
}: Omit<Options, "chains"> & { readonly chains?: Options["chains"] | undefined }) =>
  Layer.effect(CoinbaseWallet)(
    Effect.gen(function* () {
      const ids = (chains ?? (yield* Chains).all).map((chain) => chain.id);
      const { available } = yield* Popup.Popup;
      const windows = yield* Windows.make({
        url,
        loadTimeout,
        app: { name: metadata.name, icon: metadata.icons?.[0] ?? "", chains: ids },
      });
      const { cancel, disconnect, provider } = yield* Provider.make({
        chains: ids,
        // an app may have no chain: Coinbase's SDK starts on this one too when it is told of none
        first: ids[0] ?? 1,
        key: `coinbase/${named(url)}`,
        windows,
      });
      return {
        provider,
        blocked: windows.blocked,
        disconnect,
        cancel,
        listed: available && !inApp(),
      };
    }),
  ) as Layer.Layer<CoinbaseWallet, never, Popup.Popup | KeyValueStore | HttpClient.HttpClient>;

/**
 * Over the `Popup` in context: a wallet a test controls, or a window of your own. `layer` gives
 * it the popup of the browser. The wallet is told of `chains`, or of every chain of
 * `Transport.chains` when they are left out.
 *
 * The keys of the page, the account and its chain are kept in the store under
 * `coinbase/<host of the wallet>`. The page reads them again before answering or asking the wallet
 * since another tab may have changed them. If the store fails, the page goes on in memory.
 * Whoever reads the store can read what the page and the wallet say to each other. They
 * cannot sign: that takes the person, their passkey, and the popup.
 */
export const onPopup: {
  /**
   * Over the `Popup` in context, for every chain of `Transport.chains`, in their order. The account
   * starts on the first one.
   */
  (
    options: Omit<Options, "chains"> & { readonly chains?: undefined },
  ): Layer.Layer<
    CoinbaseWallet,
    never,
    Popup.Popup | KeyValueStore | HttpClient.HttpClient | Chains
  >;
  /** Over the `Popup` in context, for the chains it is given. */
  (
    options: Options,
  ): Layer.Layer<CoinbaseWallet, never, Popup.Popup | KeyValueStore | HttpClient.HttpClient>;
} = made;

/**
 * Over a popup of this browser. When the page knows it needs the person, it calls `window.open`
 * before waiting for the store, while still in the click. A change in another tab may mean it
 * only learns this from the store. A browser can refuse the popup even in a click.
 *
 * The wallet is told of `chains`, or of every chain of `Transport.chains` when they are left out.
 */
export const layer: {
  /**
   * Over a popup of this browser, for every chain of `Transport.chains`, in their order. The account
   * starts on the first one.
   */
  (
    options: Omit<Options, "chains"> & { readonly chains?: undefined },
  ): Layer.Layer<CoinbaseWallet, never, KeyValueStore | HttpClient.HttpClient | Chains>;
  /** Over a popup of this browser, for the chains it is given. */
  (options: Options): Layer.Layer<CoinbaseWallet, never, KeyValueStore | HttpClient.HttpClient>;
} = (options: Parameters<typeof made>[0]) => Layer.provide(made(options), Popup.browser);

/**
 * The `id` of this wallet in a list, and in the state of a connection. The one of the extension is
 * `com.coinbase.wallet`: two wallets of one id are one in a list.
 */
export const id = "com.coinbase.keys";

/**
 * A list of one wallet, `{ id: "com.coinbase.keys", name: "Coinbase Wallet (passkey)" }`, for
 * `Wallets.all`. It is empty in the browser of Coinbase's own app, where `Wallets.browser` has the
 * wallet as the host of the page, and where the `Popup` opens nothing: on a server. A server has
 * no `localStorage` either: give it another store, or layers without this wallet.
 *
 * It has the page show a popup that the browser refused, for a click to open. `Connection.waiting` gives
 * it with the request it is for, so a page that follows that needs no `blocked`.
 */
export const wallets: Layer.Layer<Wallets.Wallets, never, CoinbaseWallet> = Layer.unwrap(
  CoinbaseWallet.useSync(({ blocked, cancel, disconnect, listed, provider }) =>
    of(
      listed
        ? [
            {
              id,
              // the extension is "Coinbase Wallet": a user who has both sees two names
              name: "Coinbase Wallet (passkey)",
              icon: logos.coinbase,
              kind: "passkey",
              shows: Stream.map(
                blocked,
                Option.map(({ cancel, open }): Wallets.Window => ({
                  _tag: "Window",
                  open,
                  cancel,
                })),
              ),
              provider: Effect.succeed(provider),
              disconnect,
              cancel,
            },
          ]
        : [],
    ),
  ),
);

/**
 * The request that waits for a click now, and none when no request does. A browser refuses a popup
 * that is not opened in a click: while somebody runs this stream, such a request waits for
 * `open` or `cancel`. With nobody after a second, it fails.
 */
export const blocked: Stream.Stream<Option.Option<Blocked>, never, CoinbaseWallet> = Stream.unwrap(
  CoinbaseWallet.useSync((wallet) => wallet.blocked),
);

/** The provider alone, for a program without `Connection`: `Eip1193.layer(provider)`. */
export const provider: Effect.Effect<Eip1193.Provider, never, CoinbaseWallet> =
  CoinbaseWallet.useSync((wallet) => wallet.provider);
