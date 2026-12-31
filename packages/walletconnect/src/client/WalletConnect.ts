/**
 * An app's side of WalletConnect: it shows a code, a wallet scans it, and what comes back is a
 * provider like any other wallet's.
 */
import { type DateTime, type Duration, Effect, Layer, type Option, Redacted, Stream } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type { WebSocketConstructor } from "effect/socket/Socket";
import type * as Chain from "@ethect/core/Chain";
import type * as Eip1193 from "@ethect/core/Eip1193";
import type * as Signer from "@ethect/core/Signer";
import { Chains } from "@ethect/core/Transport";
import type { WalletConnectError } from "../protocol/errors.ts";
import type { Metadata } from "../protocol/metadata.ts";
import type { Account } from "../protocol/namespaces.ts";
import type { RelayError } from "../relay/errors.ts";
import type { Relay } from "../relay/service.ts";
import * as Relays from "../relay/Relay.ts";
import type { App } from "./app.ts";
import { make } from "./make.ts";
import { Project, WalletConnect } from "./service.ts";
import { tolerant } from "./store.ts";

export { WalletConnectError as Error } from "../protocol/errors.ts";
export type { Metadata } from "../protocol/metadata.ts";
export type { Account } from "../protocol/namespaces.ts";
export type { App } from "./app.ts";
export { directory } from "./directory.ts";
export { link } from "./link.ts";
export { reasonOf } from "./provider.ts";
export { Project, WalletConnect } from "./service.ts";
export { apps, id, wallets } from "./wallets.ts";

/** What a session allows, as it stands now: the wallet can change it. */
export interface Approved {
  /** An account is an address on a chain: the same address is there once for each of its chains. */
  readonly accounts: ReadonlyArray<Account>;
  readonly methods: ReadonlyArray<string>;
  readonly events: ReadonlyArray<string>;
  /** Seven days after the wallet approved it, or last extended it. */
  readonly expiresAt: DateTime.Utc;
}

/**
 * What an app asks a wallet for, when it is not what the layer says. The wallet has to approve none
 * of it, and may approve more: other chains, other methods, and it may add to them later.
 * `Session.get` is what it approved.
 */
export interface ConnectOptions {
  /**
   * The app that the person picked, for a list of your own: `code` and the session have it, and so
   * does the next page. `WalletConnect.apps` does it for its entries, and speaks for the sessions
   * that have their app. The wallet that scans the code may be another one: `Session.peer` says.
   */
  readonly app?: App;
  /** The session starts on the first one the wallet approves. */
  readonly chains?: readonly [Chain.Chain, ...ReadonlyArray<Chain.Chain>];
  /** The methods the app calls. Default: every one that `Signer` and `Connection` send. */
  readonly methods?: ReadonlyArray<string>;
  /**
   * How long the code is good for. Five minutes is the default and the most: a longer one, such as
   * `"1 hour"`, is five minutes. The wallet is told. Once the code is over, `approval` checks for
   * an answer at the relay before it fails with `NoAnswer`. A duration that is invalid or no more
   * than zero makes no code: `InvalidOption`.
   */
  readonly timeout?: Duration.Input;
  /** Told to the wallet as they are (CAIP-25). */
  readonly sessionProperties?: Readonly<Record<string, string>>;
  /** The same, by chain: `{ "eip155:8453": { … } }`. */
  readonly scopedProperties?: Readonly<Record<string, unknown>>;
}

/** What a wallet is told of the app, and what it is asked for each time the app connects. */
export interface Options extends Omit<ConnectOptions, "app"> {
  readonly metadata: Metadata;
  /**
   * The chains of the app. A session starts on the first one the wallet approves. `layer` and
   * `onRelay` take those of `Transport.chains` when they are given none.
   */
  readonly chains: readonly [Chain.Chain, ...ReadonlyArray<Chain.Chain>];
}

/** A code to show, and the wallet's answer to it. */
export interface Pairing {
  /**
   * The text of the code, `wc:…`: draw it as a QR code, or open it on a phone with
   * `WalletConnect.link`. Good until its `timeout`, and for one wallet. It has a key in it: keep it
   * nowhere.
   */
  readonly uri: string;
  /**
   * Waits until the person approves in the wallet, and gives the session. When they approve the code
   * of an earlier page meanwhile, one the browser closed, it gives that session, and this code is
   * given up.
   *
   * Interrupted, the code is given up: a wallet that shows it is told so. Of several who wait, the
   * last one gives it up. A session that is one of `sessions` by then stays.
   */
  readonly approval: Effect.Effect<Session, Signer.Rejected | WalletConnectError | RelayError>;
}

/** The code to show now. */
export interface Code {
  /** The text of the code: draw it as a QR code. */
  readonly uri: string;
  /**
   * The person closed it. It is no refusal, and nothing fails: what waits for the wallet is
   * interrupted, and the `Connection` that asked is as it was before.
   */
  readonly cancel: Effect.Effect<void>;
  /** The app it is for, when `connect` was given one. */
  readonly app?: App;
}

/**
 * A wallet that approved: an EIP-1193 provider, as the one of a browser wallet. The accounts, the
 * chain, and the switch to another approved chain are answered here, and the rest by the wallet.
 */
export interface Session extends Eip1193.Provider {
  readonly topic: string;
  /** The wallet, as it says it is. */
  readonly peer: Metadata;
  /** The app that `connect` was given, which may not be the wallet that scanned the code. */
  readonly app?: App;
  /** What the wallet approved, as it stands. Nothing, once the session is over. */
  readonly get: Effect.Effect<Approved>;
  /** `Signer.wallet(session)`: what signs and sends with the wallet. */
  readonly signer: Layer.Layer<Signer.Signer | Signer.Sender>;
  /** Forgets the session, and tells the wallet: within 5 seconds, or when this app next starts. */
  readonly disconnect: Effect.Effect<void>;
}

/**
 * Makes a code for a wallet to scan: `uri` is what to draw, and `approval` waits for the person to
 * approve. The wallet is asked for what the layer says, and for what `options` says in its place,
 * this once. The code is kept in the `KeyValueStore` for as long as it is good, so that the next page
 * goes on with it.
 */
export const connect = (
  options?: ConnectOptions,
): Effect.Effect<Pairing, WalletConnectError | RelayError, WalletConnect> =>
  WalletConnect.use((service) => service.connect(options));

/**
 * The sessions there are, those of earlier visits included, the latest first.
 *
 * When an earlier page was closed with its code on screen, the first call waits until the relay said
 * whether a wallet approved that code: 5 seconds at most. With no such code it waits for nothing.
 *
 * A wallet that disconnected while the page was closed may still be in the first list: the page hears
 * of it a moment later in `changes`. A request to sign or send checks first and fails with
 * `Disconnected`: nothing is sent.
 */
export const sessions: Effect.Effect<
  ReadonlyArray<Session>,
  WalletConnectError,
  WalletConnect
> = WalletConnect.use((service) => service.sessions);

/**
 * The same list, and again each time a session is made, changed or ended. It has what is known now, and
 * does not wait for a code of an earlier page. A store that cannot be read is logged, and the sessions
 * this program knows are given.
 */
export const changes: Stream.Stream<ReadonlyArray<Session>, never, WalletConnect> = Stream.unwrap(
  WalletConnect.useSync((service) => service.changes),
);

/**
 * The code that waits for a wallet, and none once it is no longer needed. For a page that
 * connects through `Connection`, and has to show the code of whoever asked.
 */
export const code: Stream.Stream<Option.Option<Code>, never, WalletConnect> = Stream.unwrap(
  WalletConnect.useSync((service) => service.code),
);

/** With no `chains`, it needs those of the app: the signature that leaves them out says so. */
const forChains = ({
  chains,
  ...app
}: Omit<Options, "chains"> & { readonly chains?: Options["chains"] | undefined }) =>
  Layer.effect(WalletConnect)(
    Effect.flatMap(
      chains === undefined ? Chains.useSync(({ all }) => all) : Effect.succeed(chains),
      (all) => make(app, all),
    ),
  ) as Layer.Layer<WalletConnect, never, KeyValueStore | Relay>;

/**
 * WalletConnect on the relay in context, with the sessions in the `KeyValueStore` in context. What
 * the store refuses to keep is in memory, until the next start. The relay has an identity to keep as
 * well, and fails with `Storage` when its store refuses it. A wallet is asked for `chains`, or for
 * every chain of `Transport.chains` when it is left out.
 */
export const onRelay: {
  /**
   * WalletConnect on the relay in context, for every chain of `Transport.chains`, in their order.
   * The sessions are kept in the `KeyValueStore` in context, or in memory when it refuses them.
   */
  (
    options: Omit<Options, "chains"> & { readonly chains?: undefined },
  ): Layer.Layer<WalletConnect, never, KeyValueStore | Relay | Chains>;
  /**
   * WalletConnect on the relay in context, for the chains it is given. The sessions are kept in the
   * `KeyValueStore` in context, or in memory when it refuses them.
   */
  (options: Options): Layer.Layer<WalletConnect, never, KeyValueStore | Relay>;
} = (options: Parameters<typeof forChains>[0]) => tolerant(forChains(options));

/**
 * WalletConnect on Reown's relay, the one every wallet is on. Its project id is made on
 * https://dashboard.reown.com. The sessions and their keys are kept in the `KeyValueStore`. What it
 * refuses to keep is in memory until the next start, with a warning in the log: a phone connects in a
 * page whose storage is full. A socket is open while there is something to listen to, one for all the
 * tabs of an app: see `Relay.acrossTabs`. It gives that relay too, so that a page can say with
 * `Relay.changes` that the network is away, and the project, for `directory`. A wallet is asked for
 * `chains`, or for every chain of `Transport.chains` when it is left out.
 */
export const layer: {
  /**
   * WalletConnect on Reown's relay, for every chain of `Transport.chains`, in their order. Its
   * project id is made on https://dashboard.reown.com. The sessions and their keys are kept in the
   * `KeyValueStore`, or in memory when it refuses them. It gives the relay too: a page says with
   * `Relay.changes` that the network is away.
   */
  (
    options: Omit<Options, "chains"> & {
      readonly chains?: undefined;
      readonly projectId: string;
    },
  ): Layer.Layer<
    WalletConnect | Relay | Project,
    never,
    KeyValueStore | WebSocketConstructor | Chains
  >;
  /**
   * WalletConnect on Reown's relay, for the chains it is given. Its project id is made on
   * https://dashboard.reown.com. The sessions and their keys are kept in the `KeyValueStore`, or in
   * memory when it refuses them. It gives the relay too: a page says with `Relay.changes` that the
   * network is away.
   */
  (
    options: Options & { readonly projectId: string },
  ): Layer.Layer<WalletConnect | Relay | Project, never, KeyValueStore | WebSocketConstructor>;
} = (options: Parameters<typeof forChains>[0] & { readonly projectId: string }) =>
  Layer.merge(
    // the identity at the relay is kept with the sessions: what the store refuses is in one memory
    tolerant(Layer.provideMerge(forChains(options), Relays.acrossTabs(Relays.reown(options)))),
    Layer.succeed(Project)({ id: Redacted.make(options.projectId) }),
  );
