/**
 * The wallets a page can talk to: a list, and a stream of it that tells when a
 * wallet announces itself.
 */
import { Array as Arr, Effect, type Option, Schema, Stream } from "effect";
// The errors of a signer are classes of another module, declared in a private file. They are
// taken through that module, so that a declaration that names one finds the module with it.
import type * as Signer from "../signer/Signer.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { Wallets, type WalletsError } from "./service.ts";

export { browser } from "./browser.ts";
export { revoking } from "./revoking.ts";
export { Wallets, WalletsError as Error } from "./service.ts";
export { all, map, of } from "./sources.ts";
export { storage } from "./storage.ts";

/**
 * How a person reaches a wallet:
 *
 * ```text
 * "extension"   it is installed in this browser
 * "phone"       the app of a phone: a code to scan, or its link when the page is on that phone
 * "passkey"     a window that the page opens, with nothing to install
 * "any"         whichever wallet scans the code
 * ```
 */
export type Kind = "extension" | "phone" | "passkey" | "any";

/** Where a person who does not have a wallet gets it: the address of each page. */
export interface Get {
  /** Its page in the App Store. */
  readonly ios?: string;
  /** Its page in Google Play. */
  readonly android?: string;
  /** Its own site. */
  readonly site?: string;
}

/**
 * What a wallet has the page show while it waits for its person. An extension has nothing here: it
 * shows a window of its own.
 */
export type Shown = Code | Window | App;

/** A code that a phone scans. */
export interface Code {
  readonly _tag: "Code";
  /** The text of the code: draw it as a QR code. It has a key in it: keep it nowhere. */
  readonly uri: string;
  /** Opens the app of this wallet on the code, on the phone the page is on: for the `href` of a link. */
  readonly link?: string;
  /** The person closed it. It is no refusal, and nothing fails: whoever waits is interrupted. */
  readonly cancel: Effect.Effect<void>;
}

/** The browser refused the window of the wallet, and lets it open in a click. */
export interface Window {
  readonly _tag: "Window";
  /** Opens it. Run it from a click, and the request goes on. */
  readonly open: Effect.Effect<void>;
  /** Gives the request up: whoever waits for it gets `Signer.Rejected`. */
  readonly cancel: Effect.Effect<void>;
}

/** The request is in the app of a phone. */
export interface App {
  readonly _tag: "App";
  /** Opens that app on the phone the page is on: for the `href` of a link. */
  readonly link: string;
}

/** A wallet the page can talk to. */
export interface Wallet {
  /**
   * Stable across visits: the wallet's reverse domain name, or `"injected"` for `window.ethereum`,
   * which is listed while no wallet has announced itself.
   */
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  /** How a person reaches it. Left out for a wallet of your own that is none of these. */
  readonly kind?: Kind;
  /** Where to get it. */
  readonly get?: Get;
  /**
   * What the page has to show for it, and none most of the time. `Connection.waiting` follows it for
   * the wallet that is asked, and for the connected one.
   */
  readonly shows?: Stream.Stream<Option.Option<Shown>>;
  /**
   * Asked for when connecting and when reconnecting, which happens as the page loads: load an
   * SDK here, and open nothing. What the user has to agree to is asked by the provider, when it
   * is sent `eth_requestAccounts`.
   */
  readonly provider: Effect.Effect<Eip1193.Provider, Signer.Error>;
  /**
   * The page runs inside this wallet: in the browser of its app, or in a frame it opened.
   * `Connection.reconnect` connects it, whether the page was connected before or not.
   */
  readonly host?: boolean;
  /**
   * Ends what the wallet keeps open for the app: a session with a phone, the keys of a popup.
   * `Connection.disconnect` runs it and waits for it: for the connected wallet, for the one that
   * is being asked, and for a remembered one whose `provider` never ran in this page. A
   * `Connection.connect` to another wallet runs it for the one before, and waits for nothing.
   *
   * A `Connection.connect` to this same wallet waits for it to end, so that it opens something
   * new and not what is being ended. Another wallet is connected at once. A wallet that may not
   * answer puts its own limit on it.
   */
  readonly disconnect?: Effect.Effect<void>;
  /**
   * Has the wallet forget the page, so that the user is asked again the next time. Only
   * `Connection.disconnect` runs it, at the same time as `disconnect`: a wallet that another one
   * takes the place of keeps its permission. `Wallets.revoking` sets it. As for `disconnect`, a
   * wallet that may not answer puts its own limit on it.
   */
  readonly forget?: Effect.Effect<void>;
  /**
   * Gives up what the wallet shows for a connection nobody waits for any more: a popup, a code to
   * scan. What the wallet has open already, a session, stays.
   *
   * `Connection` runs it when a connection is interrupted, or when another wallet is picked, and
   * never when this one has answered. For `Siwe.connect` the answer is the signature: the wallet
   * may be connected by then, and what it shows is a message to sign. Nobody waits for it but a
   * `Connection.connect` to this same wallet, which asks again once it has ended. As for
   * `disconnect`, a wallet that may not answer puts its own limit on it.
   */
  readonly cancel?: Effect.Effect<void>;
}

/**
 * What a picker shows of a wallet, as plain data. A {@link Wallet} holds effects, so it cannot be in
 * a message, a store or JSON: this can. {@link find} gives the wallet back from its `id`.
 */
export interface Info extends Pick<Wallet, "id" | "name" | "icon" | "kind" | "get" | "host"> {}
/** Schema: an {@link Info}, for one in data of your own. */
export const Info: Schema.Codec<Info> = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  icon: Schema.optionalKey(Schema.String),
  kind: Schema.optionalKey(Schema.Literals(["extension", "phone", "passkey", "any"])),
  get: Schema.optionalKey(
    Schema.Struct({
      ios: Schema.optionalKey(Schema.String),
      android: Schema.optionalKey(Schema.String),
      site: Schema.optionalKey(Schema.String),
    }),
  ),
  host: Schema.optionalKey(Schema.Boolean),
});

/** The plain data of a wallet: all but what it does. */
export const info = ({ get, host, icon, id, kind, name }: Wallet): Info => ({
  id,
  name,
  ...(icon !== undefined && { icon }),
  ...(kind !== undefined && { kind }),
  ...(get !== undefined && { get }),
  ...(host !== undefined && { host }),
});

/** The wallets known now. */
export const get: Effect.Effect<ReadonlyArray<Wallet>, never, Wallets> = Wallets.use(
  (wallets) => wallets.get,
);

/** The list now, and again each time a wallet announces itself. */
export const changes: Stream.Stream<ReadonlyArray<Wallet>, never, Wallets> = Stream.unwrap(
  Wallets.useSync((wallets) => wallets.changes),
);

/**
 * Loads the wallets that the list does not have yet, for a source that has hundreds of them and
 * does not load them by itself: run it when a page shows all wallets. {@link get} and
 * {@link changes} have them once it is done. A list that is whole already does nothing.
 */
export const more: Effect.Effect<void, WalletsError, Wallets> = Wallets.use(
  (wallets) => wallets.more ?? Effect.void,
);

/**
 * The wallet of this `id`, or none while the list does not have it: an extension that loads late
 * announces itself later, and {@link changes} says so.
 *
 * ```ts
 * const wallet = yield* Wallets.find("io.metamask");
 * if (Option.isSome(wallet)) yield* Connection.connect(wallet.value);
 * ```
 */
export const find = (id: string): Effect.Effect<Option.Option<Wallet>, never, Wallets> =>
  Effect.map(
    get,
    Arr.findFirst((wallet) => wallet.id === id),
  );
