import { Context, type Effect, type Option, type Stream } from "effect";
import type * as Chain from "../../chain/Chain.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Method from "../../rpc/Method.ts";
import { type SignerRejected, SignerError } from "../../signer/errors.ts";
import type { Transport } from "../../transport/service.ts";
import type { Wallet } from "../service.ts";
import type { Connected, Session, State, Waiting } from "../Connection.ts";

// Declared in the file of its module, `Connection`.
export type { Session } from "../Connection.ts";

/** Service: the connection of an app. */
export class Connection extends Context.Service<
  Connection,
  {
    readonly get: Effect.Effect<State>;
    readonly changes: Stream.Stream<State>;
    /** What waits for the person in their wallet, and none when nothing does. */
    readonly waiting: Stream.Stream<Option.Option<Waiting>>;
    /**
     * `accounts` is the request that asks the wallet for its accounts, with a prompt:
     * `eth_requestAccounts` when it is left out.
     */
    readonly connect: (
      wallet: Wallet,
      accounts?: Effect.Effect<ReadonlyArray<Address.Address>, Method.Error, Transport>,
    ) => Effect.Effect<Connected, SignerRejected | SignerError>;
    /**
     * Asks the wallet that was just connected for something more that it shows its user, such as a
     * signature, as a part of connecting it. It is given up as `connect` is: when it is
     * interrupted, when a wallet is picked, or when the user disconnects. The wallet's own
     * `cancel` then runs. The connection stays, whatever becomes of it.
     */
    readonly prompt: <A, E, R>(
      wallet: Wallet,
      asks: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    readonly cancel: Effect.Effect<void>;
    readonly reconnect: Effect.Effect<State>;
    readonly disconnect: Effect.Effect<void>;
    readonly switchChain: (
      chain: number | Chain.Chain,
    ) => Effect.Effect<void, SignerRejected | SignerError>;
    /**
     * The wallet to sign with. A `reconnect` that runs is waited for. With no wallet connected, and
     * while the user connects another one, it fails with `SignerError` `Disconnected`.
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
  new SignerError({
    reason: { _tag: "Disconnected" },
    message: "A wallet is being asked to connect",
  });

/** What asking for a signature fails with when there is no wallet to give one. */
export const noWallet = (why?: string): SignerError =>
  new SignerError({
    reason: { _tag: "Disconnected" },
    message: why === undefined ? "No wallet is connected" : `No wallet is connected: ${why}`,
  });
