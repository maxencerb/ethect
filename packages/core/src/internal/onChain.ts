import { Effect } from "effect";
import { TransportUnknownChain } from "../transport/unknownChain.ts";
import { type Error, Transport } from "../transport/service.ts";
import { Staying } from "../transport/staying.ts";
import { moving } from "./chain.ts";
import { chainId as transportChainId } from "./chainId.ts";

/**
 * Fails unless the transport in context is on the chain of what is asked about, which a program
 * may have read back from storage. `what` is on that chain, and `verb` is what to do there.
 */
export const onChain = (
  chainId: number,
  what: string,
  verb: string,
): Effect.Effect<void, TransportUnknownChain | Error, Transport> =>
  Effect.flatMap(transportChainId, (actual) =>
    actual === chainId
      ? Effect.void
      : Effect.fail(
          new TransportUnknownChain({
            chainId,
            message: `${what} is on chain ${chainId}, and the transport in context is on chain ${actual}: ${verb} under Transport.on(${chainId}), or with the transport of that chain`,
          }),
        ),
  );

/**
 * Runs an effect that asks about something of a chain, where the transport is. A wallet given for no
 * chain, which its user moves meanwhile, says nothing more: what it is asked fails, until it is back.
 */
export const staying =
  (id: number) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(effect, Staying, { id });

/** The same for something of whichever chain the transport is on as the effect starts. */
export const stayingHere = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | Error, R | Transport> =>
  Transport.use((transport): Effect.Effect<A, E | Error, R | Transport> =>
    moving(transport) ? Effect.flatMap(transportChainId, (id) => staying(id)(effect)) : effect,
  );
