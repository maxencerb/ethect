import { Context, type Effect, type Scope, type Stream } from "effect";
import type { RelayError } from "./errors.ts";
import type { Incoming, Outgoing, State } from "./Relay.ts";

// Declared in the file of their module, `Relay`.
export type { Incoming, Outgoing, State } from "./Relay.ts";

/**
 * What carries sealed messages from one side to the other, and keeps them for a side that is
 * away. A topic is a mailbox: whoever knows its name can leave a message there, and read it.
 */
export class Relay extends Context.Service<
  Relay,
  {
    /**
     * Who the relay takes this side for. A session goes on under the identity it was made with:
     * to Reown's relay, another one is a stranger to its topic, and hears nothing.
     */
    readonly id: Effect.Effect<string, RelayError>;
    /**
     * Done once the relay has the message. A failure says that nothing was sent, but for
     * `Unconfirmed`: a message that went out is published again on each connection, the same one,
     * until the relay says that it has it. It fails so once the message is no longer good.
     */
    readonly publish: (message: Outgoing) => Effect.Effect<void, RelayError>;
    /**
     * Has `receive` run for every message of a topic, those kept while this side was away first,
     * one at a time and in order, until the scope closes. A message is acknowledged once
     * `receive` is done with it: one that was not comes again.
     *
     * A message may come twice, and so may one this side published: `receive` tells them apart.
     */
    readonly subscribe: (
      topic: string,
      receive: (message: Incoming) => Effect.Effect<void>,
    ) => Effect.Effect<void, RelayError, Scope.Scope>;
    /**
     * Asks the relay again for what it keeps for a topic that is listened to, on a connection that
     * answers, and is done once `receive` has read it. What a program does after it was away,
     * before it says that nothing came, or sends what an end of the other side makes void.
     */
    readonly refresh: (topic: string) => Effect.Effect<void, RelayError>;
    /**
     * Where the connection stands: the state there is first, and then each one that follows. It
     * ends when the relay is closed.
     */
    readonly changes: Stream.Stream<State>;
  }
>()("@ethect/walletconnect/Relay") {}
