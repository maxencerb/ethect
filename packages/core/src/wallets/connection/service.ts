import { Context, type Effect, type Scope, type Stream } from "effect";
import type * as Chain from "../../chain/Chain.ts";
import { type Rejected, SignerError } from "../../signer/errors.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import type { Wallet } from "../service.ts";
import type { Connected, State } from "./state.ts";

/** The wallet an app is connected to, for as long as it is. */
export interface Session {
  readonly provider: Eip1193.Provider;
  /** Closed when the wallet is no longer the connected one: what listens to it listens in here. */
  readonly scope: Scope.Scope;
}

/** The connection of an app. */
export class Connection extends Context.Service<
  Connection,
  {
    readonly get: Effect.Effect<State>;
    readonly changes: Stream.Stream<State>;
    readonly connect: (wallet: Wallet) => Effect.Effect<Connected, Rejected | SignerError>;
    readonly reconnect: Effect.Effect<State>;
    readonly disconnect: Effect.Effect<void>;
    readonly switchChain: (
      chain: number | Chain.Chain,
    ) => Effect.Effect<void, Rejected | SignerError>;
    /**
     * The wallet to sign with. While the state is `reconnecting`, it waits for
     * a running `reconnect` to end. With no wallet connected, it fails with
     * `SignerError` `"Disconnected"`.
     */
    readonly session: Effect.Effect<Session, SignerError>;
  }
>()("@ethect/core/Connection") {}

/** What asking for a signature fails with when there is no wallet to give one. */
export const noWallet = (why?: string): SignerError =>
  new SignerError({
    reason: "Disconnected",
    message: why === undefined ? "No wallet is connected" : `No wallet is connected: ${why}`,
  });
