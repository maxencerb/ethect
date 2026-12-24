import { Effect, Layer } from "effect";
import * as HttpClient from "effect/http/HttpClient";
import { TransportError } from "../../errors/TransportError.ts";
import type * as Call from "../Call.ts";
import { complete } from "../complete.ts";
import { Reader } from "../Reader.ts";
import { following } from "./following.ts";
import type { Unanswered } from "./gateway.ts";

// Declared in the file of its module, `Call`.
export type { CcipRead } from "../Call.ts";

const failed = ({ reason, message }: Unanswered) =>
  Effect.fail(new TransportError({ reason, message }));

/**
 * CCIP read (EIP-3668): a reader that follows the offchain lookups of the reader it is given. A
 * contract that keeps its data on a server reverts with `OffchainLookup`. The read then asks the
 * server the contract names, and calls the contract back with the answer, which it checks.
 *
 * It is never on by default: the contract chooses the server, and the server is sent the address
 * of the contract, the data it asks with, and the IP address of the program. `hosts` lists the
 * only servers to ask.
 *
 * ```ts
 * const Reads = Call.ccipRead({ hosts: ["prices.example.com"] }).pipe(
 *   Layer.provideMerge(Transport.layer(mainnet)),
 *   Layer.provide(FetchHttpClient.layer),
 * )
 * ```
 *
 * A server that does not answer, or a contract that asks for what it may not, is a
 * `TransportError` whose message says which. Any other revert is the contract's, as without it.
 *
 * ```text
 * service   gives Call.Reader; needs Call.Reader, the reader it wraps, and HttpClient
 * RPC       what the reader sends, and once more per lookup, for the call back. Four lookups a
 *           read at most
 * HTTP      GET or POST to the URLs the contract names, in order, until one answers
 * ```
 */
export const ccipRead = (
  options: Call.CcipRead = {},
): Layer.Layer<Call.Reader, never, Call.Reader | HttpClient.HttpClient> =>
  Layer.effect(Reader)(
    Effect.gen(function* () {
      const inner = yield* Reader;
      const client = yield* HttpClient.HttpClient;
      const { call, callMany } = following(inner, { client, hosts: options.hosts });
      return complete({
        call: (request) => Effect.catchTag(call(request), "Unanswered", failed),
        ...(callMany && {
          callMany: (requests: ReadonlyArray<Call.Request>) =>
            Effect.catchTag(callMany(requests), "Unanswered", failed),
        }),
      });
    }),
  );
