/**
 * Offchain lookups (EIP-3668, "CCIP read"). A contract that keeps its data
 * elsewhere reverts with `OffchainLookup`: it names servers to ask, and the
 * function to call back with what they answered.
 *
 * What `Call.ccipRead` and the lookups of ENS both read through. Each says a
 * lookup without an answer, `Unanswered`, as its own error.
 */
import { Effect } from "effect";
import * as Abi from "../../abi/Abi.ts";
import * as Err from "../../contract/Err.ts";
import type * as Revert from "../../contract/Revert.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Transport from "../../transport/service.ts";
import type { Reader, Request } from "../Call.ts";
import * as Batch from "./batch.ts";
import { ask, broken, type Unanswered } from "./gateway.ts";
import { type Http, type Servers, within } from "../../internal/http.ts";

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
type Failure = Revert.Unknown | Transport.Error | Unanswered;
type Read = Effect.Effect<Hex.Hex, Failure, Transport.Transport>;

/** How offchain lookups are followed. */
export interface Following {
  /** A request, asked as the reader asks it, and the lookup it reverts with followed. */
  readonly call: (request: Request) => Read;
  /** What follows a request that reverted: a revert that is no lookup is the failure. */
  readonly follow: (request: Request, revert: Revert.Unknown) => Read;
}

/**
 * What the servers of a lookup answered: one batch answered here, or the first gateway that
 * answers.
 */
const answered = (http: Http, lookup: OffchainLookup): Effect.Effect<Batch.Answered, Unanswered> =>
  lookup.urls.includes(Batch.LOCAL_BATCH)
    ? Batch.answer(http, lookup.callData)
    : Effect.map(
        ask(http, { sender: lookup.sender, urls: lookup.urls, data: lookup.callData }),
        (response) => ({ response, unanswered: [] }),
      );

/** The call back to the contract: `callbackFunction(response, extraData)`. */
const callback = (lookup: OffchainLookup, response: Hex.Hex): Effect.Effect<Hex.Hex, Unanswered> =>
  Abi.encode([Abi.bytes, Abi.bytes], [response, lookup.extraData]).pipe(
    Effect.map((args) => Hex.concat([lookup.callbackFunction, args])),
    Effect.mapError(({ message }) => broken(message, lookup.extraData)),
  );

/**
 * A reader's requests, asked for a layer that says itself which servers a lookup may ask: a
 * `Call.ccipRead` below it follows none of them.
 */
export const unfollowed = ({ call }: Pick<Reader, "call">): Pick<Reader, "call"> => ({
  call: (request) => call({ ...request, follow: false }),
});

/**
 * A reader's requests, with the offchain lookups they revert with followed.
 *
 * ```text
 * the read reverts with OffchainLookup(sender, urls, callData, callbackFunction, extraData)
 *   sender is not the contract called   → Unanswered, by the contract
 *   the servers are asked for callData  → no answer: Unanswered, by the gateway
 *   callbackFunction(response, extraData) is read on the contract, at the same block
 *   it reverts with OffchainLookup again → once more, four times at most
 * ```
 *
 * A batch answered here tells the contract which of its queries failed, and
 * the contract judges. When a gateway did not answer and the contract then
 * reverts, the read fails with what the gateway did: a gateway that is down is
 * not a contract that says no. A gateway that refused, with a 4xx but no 429, did
 * answer: the read then fails with the revert of the contract.
 */
export const following = (reader: Pick<Reader, "call">, servers: Servers): Following => {
  const { call } = unfollowed(reader);
  const read = (http: Http, request: Request, hops: number): Read =>
    Effect.catchTag(call(request), "RevertUnknown", (revert) =>
      reverted(http, request, hops, revert),
    );

  /** A read that reverted: with a lookup, which is followed, or with what it fails with. */
  const reverted = (http: Http, request: Request, hops: number, revert: Revert.Unknown): Read => {
    const { to } = request;
    const lookup = Err.decode([OffchainLookup], revert.data);
    if (!(lookup instanceof OffchainLookup) || to === undefined) return Effect.fail(revert);
    if (hops === MAX_HOPS) {
      const message = `${to} asked for more than ${MAX_HOPS} offchain lookups in a row`;
      return Effect.fail(broken(message, revert.data));
    }
    if (lookup.sender !== to) {
      const message = `${to} asked for an offchain lookup in the name of ${lookup.sender}`;
      return Effect.fail(broken(message, revert.data));
    }
    return followed(http, request, hops, lookup);
  };

  /** One lookup: its servers are asked, and the contract is read again with what they answered. */
  const followed = Effect.fnUntraced(function* (
    http: Http,
    request: Request,
    hops: number,
    lookup: OffchainLookup,
  ): Effect.fn.Return<Hex.Hex, Failure, Transport.Transport> {
    const { response, unanswered } = yield* answered(http, lookup);
    const data = yield* callback(lookup, response);
    return yield* Effect.catchTag(
      read(http, { ...request, data }, hops + 1),
      "RevertUnknown",
      (revert) => Effect.fail(unanswered[0] ?? revert),
    );
  });

  const follow: Following["follow"] = (request, revert) =>
    Effect.flatMap(within(servers), (http) => reverted(http, request, 0, revert));

  return {
    call: (request) =>
      Effect.catchTag(call(request), "RevertUnknown", (revert) => follow(request, revert)),
    follow,
  };
};
