import { Context, type Effect, type Stream } from "effect";
import type { WalletConnectError } from "../protocol/errors.ts";
import type { RelayError } from "../relay/errors.ts";
import type { Batch, Ended, Proposal, Request, Session } from "./Wallet.ts";

// Declared in the file of their module, `Wallet`.
export type { Ask, Batch, Ended, Offer, Proposal, Request, Session } from "./Wallet.ts";

/** A wallet's side of WalletConnect: the apps it has sessions with, and what they ask. */
export class Wallet extends Context.Service<
  Wallet,
  {
    readonly pair: (uri: string) => Effect.Effect<void, WalletConnectError | RelayError>;
    readonly proposals: Stream.Stream<Proposal>;
    readonly requests: Stream.Stream<Request>;
    readonly sessions: Effect.Effect<ReadonlyArray<Session>, WalletConnectError>;
    /** The list now, and again each time a session is made, changed or ended. */
    readonly changes: Stream.Stream<ReadonlyArray<Session>>;
    /** The last 100 sessions that ended since the wallet opened, then each new one, and who ended it. */
    readonly ended: Stream.Stream<Ended>;
    /**
     * The batches of calls sent for the app of a session, until it ends: what an app that asks
     * where its calls stand is answered from.
     */
    readonly batches: {
      readonly get: (
        session: Session,
        id: string,
      ) => Effect.Effect<Batch | undefined, WalletConnectError>;
      /** Kept in memory as well: a store that takes nothing is logged. */
      readonly set: (session: Session, batch: Batch) => Effect.Effect<void>;
      readonly remove: (session: Session, id: string) => Effect.Effect<void>;
    };
  }
>()("@ethect/walletconnect/Wallet") {}
