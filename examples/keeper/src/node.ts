import { type Chain, Transport, TransportError } from "@ethect/core";
import { Effect, type Redacted } from "effect";

/** A node that takes longer has lost the request, or is about to. */
const LIMIT = "20 seconds";

/** Fails a request the node leaves without an answer, so that it is asked again. */
const answersInTime = Transport.wrap({
  request: (request, next) =>
    next(request).pipe(
      Effect.timeoutOrElse({
        duration: LIMIT,
        orElse: () =>
          Effect.fail(
            new TransportError.TransportError({
              reason: { _tag: "ConnectionLost" },
              message: `The node did not answer ${request.method} within ${LIMIT}`,
            }),
          ),
      }),
    ),
});

/** A chain, read from the node at `url`. */
export const node = <C extends Chain.Chain>(chain: C, url: string | Redacted.Redacted<string>) =>
  chain.pipe(Transport.http(url), answersInTime);
