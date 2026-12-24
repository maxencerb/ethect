import { Effect } from "effect";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { SignerError } from "../errors.ts";

/** A transaction is for the chain of the transport it is sent on. */
export const onChain = (chainId: number): Effect.Effect<void, SignerError | Error, Transport> =>
  Effect.flatMap(transportChainId, (actual) =>
    actual === chainId
      ? Effect.void
      : Effect.fail(
          new SignerError({
            reason: "ChainMismatch",
            message: `The calls are for chain ${chainId}, and the transport in context is on chain ${actual}`,
          }),
        ),
  );
