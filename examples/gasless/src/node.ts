import { Effect, type Redacted } from "effect";
import { type Chain, Transport, TransportError } from "@ethect/core";

/** A node that takes longer has lost the request, or is about to. */
const LIMIT = "10 seconds";

// Until `Transport.http` has a time limit: fails a request that the node leaves without an answer.
const answersInTime = Transport.wrap({
  request: (request, next) =>
    next(request).pipe(
      Effect.timeoutOrElse({
        duration: LIMIT,
        orElse: () =>
          Effect.fail(
            new TransportError.TransportError({
              reason: { _tag: "Timeout" }, // it is not asked again: a silent node would take four times as long
              message: `The node did not answer ${request.method} within ${LIMIT}`,
            }),
          ),
      }),
    ),
});

/** A chain, read from the node at `url`, or from its public node. */
export const node = (chain: Chain.Chain, url?: string | Redacted.Redacted<string>) =>
  answersInTime(url ? chain.pipe(Transport.http(url)) : chain);
