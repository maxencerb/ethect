import { Effect } from "effect";
import { TransportUnknownChain } from "../transport/unknownChain.ts";
import type { Error, Transport } from "../transport/service.ts";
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
