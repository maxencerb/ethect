/**
 * A wallet's side of WalletConnect: it reads the code an app shows, agrees on a session with it,
 * and answers what the app asks. What signs and sends is the signer of the program, whichever it
 * is.
 */
import { type DateTime, type Effect, Layer, Stream } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type { WebSocketConstructor } from "effect/socket/Socket";
import type * as Address from "@ethect/core/Address";
import type * as Call from "@ethect/core/Call";
import type * as Chain from "@ethect/core/Chain";
import type * as Hex from "@ethect/core/Hex";
import type * as Signer from "@ethect/core/Signer";
import type * as Tx from "@ethect/core/Tx";
import type * as WalletCapabilities from "@ethect/core/rpc/WalletCapabilities";
import type { Approved } from "../client/WalletConnect.ts";
import type { WalletConnectError } from "../protocol/errors.ts";
import type { Refusal } from "../protocol/messages.ts";
import type { Metadata } from "../protocol/metadata.ts";
import type { RelayError } from "../relay/errors.ts";
import { reown } from "../relay/reown.ts";
import * as Relays from "../relay/Relay.ts";
import type { Relay } from "../relay/service.ts";
import { make } from "./make.ts";
import { Wallet } from "./service.ts";

export type { Account, Approved } from "../client/WalletConnect.ts";
export { WalletConnectError as Error } from "../protocol/errors.ts";
export { Refusal } from "../protocol/messages.ts";
export type { Metadata } from "../protocol/metadata.ts";
export { visible } from "../protocol/visible.ts";
export { estimate } from "./estimate.ts";
export { answer, handle } from "./handle.ts";
export { methods } from "./methods.ts";
export { run } from "./run.ts";
export { Wallet } from "./service.ts";
export { unattended } from "./unattended.ts";

/** What a wallet has for an app. A session gets the part of it that the app asked for. */
export interface Offer {
  readonly chains: ReadonlyArray<Chain.Chain>;
  /** The first one is the one the app uses, unless it lets the user pick. */
  readonly accounts: ReadonlyArray<Address.Address>;
  /** Default: {@link methods}, those that {@link handle} answers. */
  readonly methods?: ReadonlyArray<string>;
  /** Told to the app as they are (CAIP-25). */
  readonly sessionProperties?: Readonly<Record<string, unknown>>;
  /** The same, by chain: `{ "eip155:8453": { … } }`. Capabilities (EIP-5792) can be said here. */
  readonly scopedProperties?: Readonly<Record<string, unknown>>;
}

/** An app that asks for a session. */
export interface Proposal {
  /** The app, as it says it is. Nobody has checked it. */
  readonly app: Metadata;
  /** What it does not go without: `approve` fails when the wallet lacks some of it. */
  readonly required: {
    readonly chainIds: ReadonlyArray<number>;
    readonly methods: ReadonlyArray<string>;
  };
  /**
   * What it would like beside that. A wallet that lacks some of it approves the rest. An app that
   * asks for nothing at all, here and in `required`, is given what the wallet has.
   */
  readonly optional: {
    readonly chainIds: ReadonlyArray<number>;
    readonly methods: ReadonlyArray<string>;
  };
  readonly expiresAt: DateTime.Utc;
  /**
   * What the session would have if `approve` were given this offer now: what to show before the
   * person says yes. It checks the chains, accounts and methods. Only `approve` checks the app's
   * key and writes the properties. Nobody is told.
   */
  readonly preview: (offer: Offer) => Effect.Effect<Approved, WalletConnectError>;
  /**
   * Agrees on a session. When the two share nothing, or the wallet lacks what the app requires, it
   * fails with `Unsupported`, and the app is told. After a `RelayError` it can be called again.
   */
  readonly approve: (offer: Offer) => Effect.Effect<Session, WalletConnectError | RelayError>;
  /** The person said no. When the last `preview` failed, the app is told why instead. */
  readonly reject: Effect.Effect<void>;
  /** Done once nobody waits for an answer: it was given, the app is gone, or the time is over. */
  readonly over: Effect.Effect<void>;
}

/** A session with an app, on the side that decides what is in it. */
export interface Session {
  readonly topic: string;
  /** The app, as it says it is. Nobody has checked it. */
  readonly app: Metadata;
  /** What the app may use, as it stands. Nothing, once the session is over. */
  readonly get: Effect.Effect<Approved>;
  /**
   * Other chains or accounts, in place of those the session has. The wallet goes by it at once.
   * A failure may be of the event that follows the update: the app can have the update already.
   */
  readonly update: (
    offer: Pick<Offer, "chains" | "accounts">,
  ) => Effect.Effect<void, WalletConnectError | RelayError>;
  /** Seven days from now. A wallet does it each time it is opened. */
  readonly extend: Effect.Effect<void, WalletConnectError | RelayError>;
  /** An event for the app: `{ name: "chainChanged", data: 8453, chainId: 8453 }`. */
  readonly emit: (event: {
    readonly name: string;
    readonly data: unknown;
    readonly chainId: number;
  }) => Effect.Effect<void, WalletConnectError | RelayError>;
  /** Forgets the session, and tells the app: within 5 seconds, or when this wallet next starts. */
  readonly disconnect: Effect.Effect<void>;
}

/**
 * A session that is over, and what ended it:
 *
 * - `App`: the app disconnected, or refused the session once it was approved
 * - `Wallet`: `session.disconnect`, here or in another tab of this wallet
 * - `Expired`: its seven days are over
 */
export interface Ended {
  readonly _tag: "App" | "Wallet" | "Expired";
  readonly session: Session;
}

/**
 * What an app asks, read: this is what gets signed, and so what to show. `from` is an account of
 * the session on the chain of the request.
 */
export type Ask =
  /**
   * `text` is the message as text, with what hides in it written out: see {@link visible}. There is
   * none when it is no text: show the hex.
   */
  | {
      readonly _tag: "Message";
      readonly from: Address.Address;
      readonly message: Hex.Hex;
      readonly text?: string;
    }
  /**
   * EIP-712. A field that the types do not declare is not signed, and is not here. Its strings and
   * its numbers are as the app wrote them, `"0x1"` or `"01"` for 1: show them through
   * {@link visible}.
   */
  | {
      readonly _tag: "TypedData";
      readonly from: Address.Address;
      readonly data: Signer.TypedData;
    }
  /**
   * `sends` is `false` when the app only wants it signed, to send it itself: `fields` are then
   * those it set. Of a transaction to send they are `gas` and `accessList`: the wallet decides the
   * fee and the nonce.
   */
  | {
      readonly _tag: "Transaction";
      readonly from: Address.Address;
      readonly call: Call.Encoded;
      readonly fields: Tx.Fields;
      readonly sends: boolean;
    }
  /** Several calls (EIP-5792). */
  | {
      readonly _tag: "Calls";
      readonly from: Address.Address;
      readonly calls: ReadonlyArray<Call.Encoded>;
      /** Whether all of them have to be done, or none. */
      readonly atomicRequired: boolean;
      readonly capabilities: WalletCapabilities.Request;
      readonly id?: string;
    }
  /** Nothing is signed and nothing is sent: nobody has to be asked. */
  | { readonly _tag: "Read" }
  /** A method of your own: read `params`, which nobody has checked. */
  | { readonly _tag: "Other" };

/**
 * Something an app asks of the wallet. Except for a `Read`, it is kept until it is answered or
 * over, across a restart.
 */
export interface Request {
  readonly session: Session;
  /** The chain it is for: one of the session. */
  readonly chainId: number;
  readonly method: string;
  readonly params: unknown;
  readonly ask: Ask;
  readonly expiresAt: DateTime.Utc;
  /**
   * Does the work, once, and tells the app what came of it: the result, or the `Refusal`. A result
   * is JSON, and `null` when there is nothing to say.
   *
   * The first answer counts, and the work of the second is not done. Between tabs this takes Web
   * Locks and a shared store. Without them, run one wallet at a time.
   *
   * It is written down that the work began before it does. A wallet that stops in the middle does
   * not begin again: at its next start the app is told that it may have been done. A `Read` is never
   * written down: each tab may answer it.
   *
   * It gives `true` when this call answered, a refusal included. The app may never hear it.
   * It gives `false` when the time was over, the session ended, or another answer came first.
   * Then the work is not done.
   *
   * A defect of the work is logged, and the app is told that it may have been done.
   */
  readonly answerWith: <R>(
    work: Effect.Effect<object | string | number | boolean | null, Refusal, R>,
  ) => Effect.Effect<boolean, never, R>;
  /** The person said no. */
  readonly reject: Effect.Effect<void>;
  /** Done when answered, or when the session or time ends before the answer begins. */
  readonly over: Effect.Effect<void>;
}

/** Calls of an app (EIP-5792), under the id the app knows them by. */
export interface Batch {
  readonly id: string;
  readonly chainId: number;
  /** What follows them. There is none until the signer gave it: they may be out, or not. */
  readonly pending?: Tx.Pending;
  /** Whether they go as one. */
  readonly atomic: boolean;
  /** `false` when some of the calls were refused after others went out. */
  readonly whole: boolean;
}

/**
 * Reads the code an app shows. Its proposal is one of {@link proposals} once this is done.
 *
 * It fails with `Unreachable` when the relay does not answer in 10 seconds: the same code can be
 * read again. When the relay is there and no proposal comes in 10 seconds, it fails with
 * `NoAnswer`: the code was used, or the page that shows it is closed.
 */
export const pair = (uri: string): Effect.Effect<void, WalletConnectError | RelayError, Wallet> =>
  Wallet.use((wallet) => wallet.pair(uri));

/** The apps that wait for a yes or a no, the first one first, then each new one. */
export const proposals: Stream.Stream<Proposal, never, Wallet> = Stream.unwrap(
  Wallet.useSync((wallet) => wallet.proposals),
);

/** What waits for an answer, the first one first, then each new request. */
export const requests: Stream.Stream<Request, never, Wallet> = Stream.unwrap(
  Wallet.useSync((wallet) => wallet.requests),
);

/** The sessions there are, the latest first. */
export const sessions: Effect.Effect<
  ReadonlyArray<Session>,
  WalletConnectError,
  Wallet
> = Wallet.use((wallet) => wallet.sessions);

/** The same list, and again each time a session is made, changed or ended. */
export const changes: Stream.Stream<ReadonlyArray<Session>, never, Wallet> = Stream.unwrap(
  Wallet.useSync((wallet) => wallet.changes),
);

/**
 * The sessions that ended, and who ended each: the last 100 since the wallet was opened, then
 * each new one. An app that left while the wallet was closed is one of them.
 */
export const ended: Stream.Stream<Ended, never, Wallet> = Stream.unwrap(
  Wallet.useSync((wallet) => wallet.ended),
);

/** A wallet on the relay in context, with its sessions in the `KeyValueStore` in context. */
export const onRelay = (options: {
  readonly metadata: Metadata;
}): Layer.Layer<Wallet, never, KeyValueStore | Relay> => Layer.effect(Wallet)(make(options));

/**
 * A wallet on Reown's relay, the one apps are on. Its project id is made on
 * https://dashboard.reown.com. It gives that relay too, so that a page can say with `Relay.changes` that
 * the network is away.
 */
export const layer = (options: {
  readonly projectId: string;
  readonly metadata: Metadata;
}): Layer.Layer<Wallet | Relay, never, KeyValueStore | WebSocketConstructor> =>
  Layer.provideMerge(
    onRelay(options),
    Relays.acrossTabs(reown({ ...options, keptAs: "walletconnect/wallet/relay" })),
  );
