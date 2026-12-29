import { Context, type Effect, type Option, type Redacted, type Stream } from "effect";
import type * as Chain from "@ethect/core/Chain";
import type { WalletConnectError } from "../protocol/errors.ts";
import type { RelayError } from "../relay/errors.ts";
import type { App } from "./app.ts";
import type { Code, ConnectOptions, Pairing, Session } from "./WalletConnect.ts";

// Declared in the file of their module, `WalletConnect`.
export type { Approved, Code, ConnectOptions, Options, Pairing, Session } from "./WalletConnect.ts";

/** An app's side of WalletConnect: the sessions it has with wallets, and how it gets one. */
export class WalletConnect extends Context.Service<
  WalletConnect,
  {
    /** The chains of the app, which a wallet is asked for. */
    readonly chains: ReadonlyArray<Chain.Chain>;
    readonly connect: (
      options?: ConnectOptions,
    ) => Effect.Effect<Pairing, WalletConnectError | RelayError>;
    /** The first time, it waits for what became of a code of an earlier page: 5 seconds at most. */
    readonly sessions: Effect.Effect<ReadonlyArray<Session>, WalletConnectError>;
    /** The list now, and again each time a session is made, changed or ended. */
    readonly changes: Stream.Stream<ReadonlyArray<Session>>;
    /** The code that waits for a wallet, and none while no wallet is waited for. */
    readonly code: Stream.Stream<Option.Option<Code>>;
    /** All those that wait for a wallet, each for its app, the latest last. */
    readonly codes: Stream.Stream<ReadonlyArray<Code>>;
    /**
     * The apps that have a session, or a code that waits, as the store has them: those of a page
     * that is closed, and of another tab, too.
     */
    readonly picked: Effect.Effect<ReadonlyArray<App>, WalletConnectError>;
  }
>()("@ethect/walletconnect/WalletConnect") {}

/** The project of the app at Reown: what its directory of wallets is asked with. */
export class Project extends Context.Service<
  Project,
  {
    /** The id that `WalletConnect.layer` was given. No failure, log or span shows it. */
    readonly id: Redacted.Redacted<string>;
  }
>()("@ethect/walletconnect/Project") {}
