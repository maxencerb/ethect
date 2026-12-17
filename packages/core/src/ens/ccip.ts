/**
 * Offchain lookups (EIP-3668, "CCIP read"). A contract that keeps its data
 * elsewhere reverts with `OffchainLookup`: it names servers to ask, and the
 * function to call back with what they answered.
 *
 * This is a wrapper around a `Call.Reader`, for the reads of this module only.
 */
import { Effect } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Abi from "../abi/Abi.ts";
import * as Call from "../call/Call.ts";
import * as Err from "../contract/Err.ts";
import type * as Revert from "../contract/Revert.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import * as Batch from "./batch.ts";
import { type EnsError, gateway, resolver } from "./errors.ts";
import { ask } from "./gateway.ts";
import { type Http, within } from "./http.ts";
import { LOCAL_BATCH } from "./resolver.ts";
import { readBy, unpiped } from "../call/read.ts";

/** What a contract reverts with to say: ask these servers, then call me back. */
class OffchainLookup extends Err.make("OffchainLookup", {
  sender: Abi.address,
  urls: Abi.array(Abi.string),
  callData: Abi.bytes,
  callbackFunction: Abi.bytes4,
  extraData: Abi.bytes,
}) {}

/** How many lookups a read follows, one after the other. */
const MAX_HOPS = 4;

/** What a read through {@link following} fails with. */
type Failure = Revert.Unknown | Transport.Error | EnsError;

/** A reader that follows offchain lookups: a `Call.Reader` whose reads can also fail as a lookup does. */
export interface Following {
  readonly call: (request: Call.Request) => Effect.Effect<Hex.Hex, Failure, Transport.Transport>;
}

/** What the servers of a lookup answered: one batch answered here, or the first gateway that answers. */
const answered = (http: Http, lookup: OffchainLookup): Effect.Effect<Batch.Answered, EnsError> =>
  lookup.urls.includes(LOCAL_BATCH)
    ? Batch.answer(http, lookup.callData)
    : ask(http, { sender: lookup.sender, urls: lookup.urls, data: lookup.callData }).pipe(
        Effect.map((response) => ({ response, unanswered: [] })),
        Effect.mapError(({ message }) => gateway(message)),
      );

/** The call back to the contract: `callbackFunction(response, extraData)`. */
const callback = (lookup: OffchainLookup, response: Hex.Hex): Effect.Effect<Hex.Hex, EnsError> =>
  Abi.encode([Abi.bytes, Abi.bytes], [response, lookup.extraData]).pipe(
    Effect.map((args) => Hex.concat(lookup.callbackFunction, args)),
    Effect.mapError(({ message }) => resolver(message)),
  );

/**
 * A reader that follows the offchain lookups of what `reader` reads.
 *
 * ```text
 * the read reverts with OffchainLookup(sender, urls, callData, callbackFunction, extraData)
 *   sender is not the contract called   → EnsError "Resolver"
 *   the servers are asked for callData  → no answer: EnsError "Gateway"
 *   callbackFunction(response, extraData) is read on the contract, at the same block
 *   it reverts with OffchainLookup again → once more, four times at most
 * ```
 *
 * A batch answered here tells the contract which of its queries failed, and
 * the contract judges. When a gateway did not answer and the contract then
 * reverts, the read fails with what the gateway did: a gateway that is down is
 * not a name without an answer. A gateway that refused, with a 4xx, did
 * answer: the read then fails with the revert of the contract.
 */
export const following = (reader: Call.Reader, client: HttpClient.HttpClient): Following => {
  const read = (
    http: Http,
    request: Call.Request,
    hops: number,
  ): Effect.Effect<Hex.Hex, Failure, Transport.Transport> =>
    Effect.catchTag(reader.call(request), "RevertUnknown", (revert) => {
      const lookup = Err.decode([OffchainLookup], revert.data);
      if (!(lookup instanceof OffchainLookup)) return Effect.fail(revert);
      if (hops === MAX_HOPS) {
        const message = `${request.to} asked for more than ${MAX_HOPS} offchain lookups in a row`;
        return Effect.fail(resolver(message));
      }
      if (lookup.sender !== request.to) {
        const message = `${request.to} asked for an offchain lookup in the name of ${lookup.sender}`;
        return Effect.fail(resolver(message));
      }
      return followed(http, request, hops, lookup);
    });
  /** One lookup: its servers are asked, and the contract is read again with what they answered. */
  const followed = Effect.fnUntraced(function* (
    http: Http,
    request: Call.Request,
    hops: number,
    lookup: OffchainLookup,
  ) {
    const { response, unanswered } = yield* answered(http, lookup);
    const data = yield* callback(lookup, response);
    return yield* Effect.catchTag(
      read(http, { ...request, data }, hops + 1),
      "RevertUnknown",
      (reverted): Effect.Effect<never, Failure> =>
        Effect.fail(unanswered[0] === undefined ? reverted : gateway(unanswered[0])),
    );
  });
  return { call: (request) => Effect.flatMap(within(client), (http) => read(http, request, 0)) };
};

/**
 * Reads a call at the latest block, with a reader that follows offchain
 * lookups. A read of ENS is the library's own: the read options piped around a
 * lookup (`Call.block`, `Call.from`, `Call.gas`, an override, `Call.unbatched`)
 * do not reach it.
 *
 * `Call.Reader` says a reader fails with a revert or with a transport's
 * failure. This one can also fail with an `EnsError`, and the read of a call
 * passes on a failure it does not know as it is: the cast is where the types of
 * the two are joined.
 */
export const read = (reader: Following) => {
  const reading = readBy(reader as Call.How);
  return <A, E>(
    call: Call.View<A, E>,
  ): Effect.Effect<A, E | Call.Error | EnsError, Transport.Transport> => unpiped(reading(call));
};
