import { Context, type Effect, type Option, type Stream } from "effect";
import type { WalletConnectError } from "../protocol/errors.ts";
import type { RelayError } from "../relay/errors.ts";
import type { Code, ConnectOptions, Options, Pairing, Session } from "./WalletConnect.ts";

// Declared in the file of their module, `WalletConnect`.
export type { Approved, Code, ConnectOptions, Options, Pairing, Session } from "./WalletConnect.ts";

/** An app's side of WalletConnect: the sessions it has with wallets, and how it gets one. */
export class WalletConnect extends Context.Service<
  WalletConnect,
  {
    /** The chains of the app, which a wallet is asked for. */
    readonly chains: Options["chains"];
    readonly connect: (
      options?: ConnectOptions,
    ) => Effect.Effect<Pairing, WalletConnectError | RelayError>;
    /** The first time, it waits for what became of a code of an earlier page: 5 seconds at most. */
    readonly sessions: Effect.Effect<ReadonlyArray<Session>, WalletConnectError>;
    /** The list now, and again each time a session is made, changed or ended. */
    readonly changes: Stream.Stream<ReadonlyArray<Session>>;
    /** The code that waits for a wallet, and none while no wallet is waited for. */
    readonly code: Stream.Stream<Option.Option<Code>>;
  }
>()("@ethect/walletconnect/WalletConnect") {}
