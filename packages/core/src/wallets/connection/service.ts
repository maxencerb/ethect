import { Context, type Effect, type Stream } from "effect";
import type * as Chain from "../../chain/Chain.ts";
import { type SignerRejected, SignerError } from "../../signer/errors.ts";
import type { Wallet } from "../service.ts";
import type { Connected, Session, State } from "../Connection.ts";

// Declared in the file of its module, `Connection`.
export type { Session } from "../Connection.ts";

/** The connection of an app. */
export class Connection extends Context.Service<
  Connection,
  {
    readonly get: Effect.Effect<State>;
    readonly changes: Stream.Stream<State>;
    readonly connect: (wallet: Wallet) => Effect.Effect<Connected, SignerRejected | SignerError>;
    readonly cancel: Effect.Effect<void>;
    readonly reconnect: Effect.Effect<State>;
    readonly disconnect: Effect.Effect<void>;
    readonly switchChain: (
      chain: number | Chain.Any,
    ) => Effect.Effect<void, SignerRejected | SignerError>;
    /**
     * The wallet to sign with. A `reconnect` that runs is waited for. With no wallet connected, and
     * while the user connects another one, it fails with `SignerError` `"Disconnected"`.
     */
    readonly session: Effect.Effect<Session, SignerError>;
    /**
     * The wallet that is connected, also while the user connects another one: for a question
     * that signs nothing, as what became of a batch. Otherwise as `session`.
     */
    readonly openSession: Effect.Effect<Session, SignerError>;
  }
>()("@ethect/core/Connection") {}

/** What asking for a signature fails with while another wallet is asked. */
export const beingAsked = (): SignerError =>
  new SignerError({ reason: "Disconnected", message: "A wallet is being asked to connect" });

/** What asking for a signature fails with when there is no wallet to give one. */
export const noWallet = (why?: string): SignerError =>
  new SignerError({
    reason: "Disconnected",
    message: why === undefined ? "No wallet is connected" : `No wallet is connected: ${why}`,
  });
