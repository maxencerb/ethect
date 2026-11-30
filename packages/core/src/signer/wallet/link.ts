import { Effect, type Scope } from "effect";
import { addListener } from "../../internal/provider.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import type { Transport } from "../../transport/service.ts";

/**
 * Sends a request to the wallet: it runs on the transport over the wallet's
 * provider, which the signer keeps to itself. The `Transport` of an
 * application is its node, and is never that one.
 */
export type Link = <A, E>(request: Effect.Effect<A, E, Transport>) => Effect.Effect<A, E>;

/**
 * Listens to events of the wallet until the scope closes, and says whether it
 * could. A provider that cannot be listened to never says that something
 * changed: nothing it answers can be kept, and it is asked every time.
 */
export const listen = (
  provider: Eip1193.Provider,
  listeners: Readonly<Record<string, (payload: unknown) => void>>,
): Effect.Effect<boolean, never, Scope.Scope> =>
  Effect.isSuccess(
    Effect.forEach(
      Object.entries(listeners),
      ([event, listener]) => addListener(provider, event, listener),
      { discard: true },
    ),
  );
