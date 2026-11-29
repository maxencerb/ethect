import { Effect, type Scope } from "effect";
import type { Provider } from "../transport/Eip1193.ts";
import { TransportError } from "../errors/TransportError.ts";

/**
 * Listens to one of a provider's events until the scope closes. Fails when the
 * provider cannot be listened to: `on` is the part of EIP-1193 a minimal
 * provider leaves out.
 */
export const addListener = (
  provider: Provider,
  event: string,
  listener: (payload: unknown) => void,
): Effect.Effect<void, TransportError, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.try({
      try: () => void provider.on(event, listener),
      catch: (cause) =>
        new TransportError({
          reason: { _tag: "Unreachable" },
          message: `The provider's "${event}" events cannot be listened to`,
          cause,
        }),
    }),
    () => Effect.ignore(Effect.try(() => provider.removeListener(event, listener))),
  );
