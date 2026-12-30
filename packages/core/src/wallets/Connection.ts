/**
 * Which wallet an app is connected to, with which accounts, on which chain:
 * one state, as plain data that can be stored and rendered from.
 */
import { type Duration, type Effect, type Option, type Schema, type Scope, Stream } from "effect";
import type * as Chain from "../chain/Chain.ts";
import type * as Address from "../primitives/Address.ts";
import type * as WatchAsset from "../rpc/shapes/wallet/WatchAsset.ts";
// The errors of a signer are classes of another module, declared in a private file. They are
// taken through that module, so that a declaration that names one finds the module with it.
import type * as Signer from "../signer/Signer.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { states } from "./connection/schema.ts";
import { Connection } from "./connection/service.ts";
import { watchAsset as watch } from "./connection/watch.ts";
import type * as Wallets from "./Wallets.ts";

export { fromCookie, toCookie } from "./connection/cookie.ts";
export { fromJson, toJson } from "./connection/json.ts";
export { layer, type Options } from "./connection/layer.ts";
export { page } from "./connection/page.ts";
export { remembered } from "./connection/remembered.ts";
export { Connection } from "./connection/service.ts";

/**
 * Which wallet the app is connected to, with which accounts, on which chain. Plain data, told apart
 * by its `_tag`.
 */
export type State = Disconnected | Connecting | Reconnecting | Connected;
/**
 * Schema: a {@link State}, for one in data of your own:
 * `Schema.Struct({ wallet: Connection.State })`.
 *
 * It writes each account in its EIP-55 form, and reads it in any case. For a cookie or local storage
 * use {@link toCookie} and {@link toJson}: what they give back is still to be confirmed by the wallet.
 */
export const State: Schema.Codec<State, State.Encoded> = states;
export declare namespace State {
  /** A {@link State} as JSON data. A key set to `undefined` is read as absent. */
  type Encoded = Settled | Connecting;
  type Settled =
    | {
        readonly _tag: "Disconnected";
        readonly left?: string | undefined;
        readonly asked?: string | undefined;
      }
    | Known;
  /** A state with a wallet and its accounts. */
  type Known =
    | {
        readonly _tag: "Reconnecting";
        readonly wallet: string;
        readonly accounts: ReadonlyArray<string>;
        readonly chainId: number;
        readonly host?: true | undefined;
        readonly asked?: string | undefined;
      }
    | {
        readonly _tag: "Connected";
        readonly wallet: string;
        readonly accounts: readonly [string, ...Array<string>];
        readonly chainId: number;
        readonly host?: true | undefined;
      };
  interface Connecting {
    readonly _tag: "Connecting";
    readonly wallet: string;
    readonly left?: string | undefined;
    readonly replaces?: Known | undefined;
  }
}

/** No wallet: none was connected, the user left it, or it refused the page. */
export interface Disconnected {
  readonly _tag: "Disconnected";
  /**
   * The wallet the user left, or refused when the page asked by itself. `reconnect` does not
   * connect it again, even where it hosts the page: `connect` does.
   */
  readonly left?: string;
  /** The wallet that was being asked when the page closed. `reconnect` asks it with no prompt. */
  readonly asked?: string;
}

/** The wallet is being asked for its accounts, with a prompt, or without one by `reconnect`. */
export interface Connecting {
  readonly _tag: "Connecting";
  readonly wallet: string;
  /** The wallet the user left before, as in `Disconnected`, until this one is connected. */
  readonly left?: string;
  /**
   * The connection this wallet takes the place of when it is connected: the account to go on
   * showing. Nothing is signed with it meanwhile.
   */
  readonly replaces?: Connected | Reconnecting;
}

/** Read from storage, not confirmed by the wallet yet. Good enough to render with. */
export interface Reconnecting {
  readonly _tag: "Reconnecting";
  readonly wallet: string;
  readonly accounts: ReadonlyArray<Address.Address>;
  readonly chainId: number;
  /** As in `Connected`, on the last visit. `reconnect` does not wait for such a wallet. */
  readonly host?: true;
  /** As in `Disconnected`: another wallet, asked before this one is. */
  readonly asked?: string;
}

/** The wallet answered: its accounts and its chain, kept up to date as the user changes them. */
export interface Connected {
  readonly _tag: "Connected";
  readonly wallet: string;
  /** The first is the one the wallet shows as active. */
  readonly accounts: readonly [Address.Address, ...Array<Address.Address>];
  readonly chainId: number;
  /** The page runs inside this wallet: its `host` is `true` in the list. */
  readonly host?: true;
}

/** The wallet an app is connected to, for as long as it is. */
export interface Session {
  readonly provider: Eip1193.Provider;
  /** Closed when the wallet is no longer the connected one: what listens to it listens in here. */
  readonly scope: Scope.Scope;
}

/** What a wallet was asked, and has not answered: most often the person has something to do there. */
export interface Waiting {
  /** A number of its own: two payments in a row are two requests. */
  readonly id: number;
  /** The wallet, by its `id`. */
  readonly wallet: string;
  /**
   * What it was asked:
   *
   * ```text
   * "Connect"   its accounts, by `connect`. By `reconnect` too, which asks nobody
   * "Sign"      a message, or typed data
   * "Send"      a transaction, or a batch
   * "Switch"    to go to another chain
   * "Watch"     to show a token, by `watchAsset`
   * ```
   */
  readonly for: "Connect" | "Sign" | "Send" | "Switch" | "Watch";
  /** What the page has to show for it: a code to scan, a window to open, the link of an app. */
  readonly shows: Option.Option<Wallets.Shown>;
}

/** The cookie a connection is kept in: its name, and the attributes a browser reads. */
export interface CookieOptions {
  /** The name of the cookie. Default `"connection"`. */
  readonly name?: string;
  /** How long the browser keeps it. Default a year. */
  readonly maxAge?: Duration.Input;
  /** Default `"/"`: every page of the site reads it. */
  readonly path?: string;
  /** Left out by default: the cookie is for the host that set it, and not its subdomains. */
  readonly domain?: string;
  /**
   * Only sent over HTTPS, and only written there. Default: whether the page is on `https:`. A server
   * has no page, and gives `true`. Give `false` for a site that is served on `http:` too: its pages
   * there do not see the cookie otherwise. Always `true` with `sameSite: "none"`.
   */
  readonly secure?: boolean;
  /** Default `"lax"`. */
  readonly sameSite?: "strict" | "lax" | "none";
  /**
   * For a page in a frame of another site, where a browser drops any other cookie. It keeps one for
   * each site that frames the page, apart from the one of its own tab. Always with
   * `sameSite: "none"`, and so over HTTPS. Default `false`.
   */
  readonly partitioned?: boolean;
}

/** Reads the active connection. */
export const get: Effect.Effect<State, never, Connection> = Connection.use(
  (connection) => connection.get,
);

/**
 * Streams the state: the one now, and again each time the user changes account, chain or wallet.
 */
export const changes: Stream.Stream<State, never, Connection> = Stream.unwrap(
  Connection.useSync((connection) => connection.changes),
);

/**
 * Streams what waits for the person in their wallet, the connected one or the one that is asked to
 * connect, and none when nothing does. It is there for as long as a program waits for the answer: a
 * request that was given up is not in it, though its wallet may show it still. Of several, it is the one
 * that was asked last.
 *
 * Draw from it what to do: a code to scan, a window that the browser refused, the link that opens the
 * app of a phone, or that a wallet has a window open. A window that was refused waits for its button
 * while this is followed, and fails after a second when nobody does.
 */
export const waiting: Stream.Stream<Option.Option<Waiting>, never, Connection> = Stream.unwrap(
  Connection.useSync((connection) => connection.waiting),
);

/**
 * Asks the wallet for its accounts. It may prompt the user. Once it is connected, a different
 * wallet with another provider ends its connection in the background and keeps its permission.
 */
export const connect = (
  wallet: Wallets.Wallet,
): Effect.Effect<Connected, Signer.Rejected | Signer.Error, Connection> =>
  Connection.use((connection) => connection.connect(wallet));

/**
 * Gives up the wallet that is being asked: its popup or its code goes, and the state is the one
 * before. The `connect` that asked it is interrupted. With no wallet asked, it does nothing.
 */
export const cancel: Effect.Effect<void, never, Connection> = Connection.use(
  (connection) => connection.cancel,
);

/**
 * Connects the wallet the page runs inside, or else the remembered one, when the app opens. A
 * wallet asked when the page closed goes first. During a `connect`, a remembered wallet waits
 * until that ends without a connection. With none remembered, the state stays `Connecting`.
 *
 * The remembered wallet is asked without a prompt. Each wait for a wallet to appear or answer
 * lasts up to `reconnectTimeout`. A host with no account to give yet prompts its user, with no
 * time limit. A late answer may still connect a wallet if the user did nothing meanwhile.
 */
export const reconnect: Effect.Effect<State, never, Connection> = Connection.use(
  (connection) => connection.reconnect,
);

/**
 * Lets go of the wallet, which keeps the permission it gave: the next `connect` to it may not
 * prompt. `Wallets.revoking` asks the wallet to forget the page.
 *
 * The state is `Disconnected` at once, and remembers which wallet the user left. Then the wallet ends
 * what it keeps open for the app, when it has such a thing. A remembered wallet that did not answer
 * at this visit is left the same way.
 */
export const disconnect: Effect.Effect<void, never, Connection> = Connection.use(
  (connection) => connection.disconnect,
);

/**
 * Asks the wallet to change chain. With a `Chain`, a wallet that does not know the chain is offered
 * to add it. While the wallet shows a payment for another chain, it is not asked, and this fails with
 * `SignerError` `RequestPending`: Rainbow would send that payment on the new one. Until the wallet
 * answers the switch, a payment for another chain fails the same way.
 */
export const switchChain = (
  chain: number | Chain.Chain,
): Effect.Effect<void, Signer.Rejected | Signer.Error, Connection> =>
  Connection.use((connection) => connection.switchChain(chain));

/**
 * Asks the connected wallet to show a token in its list (EIP-747). It succeeds when the wallet took
 * the request, which does not say that the token was added. A user who says no is a
 * `Signer.Rejected`. Most wallets look for the token on the chain they are on: `switchChain` first
 * when that is another one. It waits for as long as the user does.
 *
 * ```ts
 * Connection.watchAsset({ type: "ERC20", options: { address: USDC, symbol: "USDC", decimals: 6 } })
 * ```
 *
 * ```text
 * service   Connection
 * RPC       wallet_watchAsset, of the connected wallet
 * ```
 */
export const watchAsset: (
  asset: WatchAsset.WatchAsset,
) => Effect.Effect<void, Signer.Rejected | Signer.Error, Connection> = watch;

/**
 * Reads the wallet to sign with: its provider, and a scope that closes when it is no longer the
 * connected one. A `reconnect` that runs is waited for: a wallet around the page may
 * ask its user meanwhile. With no wallet connected, and while the user connects another one, it
 * fails with `SignerError` `Disconnected`.
 */
export const session: Effect.Effect<Session, Signer.Error, Connection> = Connection.use(
  (connection) => connection.session,
);
