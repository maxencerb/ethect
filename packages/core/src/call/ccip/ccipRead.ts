import { Effect, Layer, Result } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Revert from "../../contract/Revert.ts";
import { servers } from "../../internal/http.ts";
import { TransportError } from "../../errors/TransportError.ts";
import type * as Call from "../Call.ts";
import { complete } from "../complete.ts";
import { Reader } from "../Reader.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type { Error } from "../../transport/service.ts";
import { following } from "./following.ts";
import type { Unanswered } from "./gateway.ts";

// Declared in the file of its module, `Call`.
export type { CcipRead } from "../Call.ts";

const failed = ({ reason, message }: Unanswered) => new TransportError({ reason, message });

/** The revert that asked for a lookup, with why it has no answer. */
const because = ({ selector, data }: Revert.Unknown, cause: Error) =>
  new Revert.Unknown({ selector, data, cause });

/** One answer of `callMany`. */
type Answer = Result.Result<Hex.Hex, Revert.Unknown>;

/**
 * Layer: CCIP read (EIP-3668), a reader that follows the offchain lookups of the reader it is
 * given. A contract that keeps its data on a server reverts with `OffchainLookup`. The read then
 * asks the server the contract names, and calls the contract back with the answer, which it checks.
 *
 * It is never on by default: the contract chooses the server, and the server is sent the address
 * of the contract, the data it asks with, and the IP address of the program. What your `HttpClient`
 * adds to every request, such as a key, goes there too. `hosts` lists the only servers to ask.
 *
 * ```ts
 * const Reads = Call.ccipRead({ hosts: ["prices.example.com"] }).pipe(
 *   Layer.provideMerge(Transport.layer(mainnet.pipe(Transport.http(url)))),
 *   Layer.provide(FetchHttpClient.layer),
 * )
 * ```
 *
 * A server that does not answer is a `TransportError` whose message says which. A contract that
 * asks for what it may not fails the read with its own revert, whose `cause` says why. In a
 * `Call.all`, a lookup with no answer is such a revert too: it fails its own call, and the
 * others have their values.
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
      const { follow } = following(inner, yield* servers(options.hosts));

      const call: Call.Reader["call"] = (request) =>
        Effect.catchTag(inner.call({ ...request, follow: false }), "RevertUnknown", (revert) =>
          Effect.catchTag(follow(request, revert), "Unanswered", (none) =>
            Effect.fail(none.by === "contract" ? because(revert, failed(none)) : failed(none)),
          ),
        );

      // the node answered every call: what fails after that is a lookup, and its own call's
      const settled = (request: Call.Request, revert: Revert.Unknown) =>
        Effect.match(follow(request, revert), {
          onSuccess: (data): Answer => Result.succeed(data),
          onFailure: (failure): Answer =>
            Result.fail(
              failure._tag === "RevertUnknown"
                ? failure
                : because(revert, failure._tag === "Unanswered" ? failed(failure) : failure),
            ),
        });

      const each: NonNullable<Call.Reader["callMany"]> = (requests) =>
        Effect.forEach(
          requests,
          (request) =>
            inner.call(request).pipe(
              Effect.map((data): Answer => Result.succeed(data)),
              Effect.catchTag("RevertUnknown", (revert) =>
                Effect.succeed<Answer>(Result.fail(revert)),
              ),
            ),
          { concurrency: "unbounded" },
        );
      const many = inner.callMany ?? each;

      return complete({
        call: (request) => (request.follow === false ? inner.call(request) : call(request)),
        callMany: (requests) =>
          Effect.flatMap(many(requests.map((each) => ({ ...each, follow: false }))), (answers) =>
            Effect.forEach(
              answers,
              (answer, index) => {
                const request = requests[index];
                return Result.isSuccess(answer) || request === undefined || request.follow === false
                  ? Effect.succeed(answer)
                  : settled(request, answer.failure);
              },
              { concurrency: "unbounded" },
            ),
          ),
      });
    }),
  );
