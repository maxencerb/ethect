/**
 * Offchain lookups (EIP-3668, "CCIP read"). A contract that keeps its data
 * elsewhere reverts with `OffchainLookup`: it names servers to ask, and the
 * function to call back with what they answered.
 *
 * What `Call.ccipRead` and the lookups of ENS both read through. Each says a
 * lookup without an answer, `Unanswered`, as its own error.
 */
import { Effect, Result } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Abi from "../../abi/Abi.ts";
import * as Err from "../../contract/Err.ts";
import type * as Revert from "../../contract/Revert.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Transport from "../../transport/service.ts";
import type { Reader, Request } from "../Call.ts";
import * as Batch from "./batch.ts";
import { ask, broken, type Unanswered } from "./gateway.ts";
import { type Http, within } from "../../internal/http.ts";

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

/** How requests leave when offchain lookups are followed: as a reader's do, with one more failure. */
export interface Following {
  readonly call: (request: Request) => Effect.Effect<Hex.Hex, Failure, Transport.Transport>;
  /** There when the reader followed has one. */
  readonly callMany?: (
    requests: ReadonlyArray<Request>,
  ) => Effect.Effect<
    ReadonlyArray<Result.Result<Hex.Hex, Revert.Unknown>>,
    Transport.Error | Unanswered,
    Transport.Transport
  >;
}

/** What the servers of a lookup answered: one batch answered here, or the first gateway that answers. */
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
    Effect.map((args) => Hex.concat(lookup.callbackFunction, args)),
    Effect.mapError(({ message }) => broken(message, lookup.extraData)),
  );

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
 * not a contract that says no. A gateway that refused, with a 4xx, did
 * answer: the read then fails with the revert of the contract.
 */
export const following = (
  { call, callMany }: Pick<Reader, "call" | "callMany">,
  client: HttpClient.HttpClient,
  hosts?: ReadonlyArray<string>,
): Following => {
  type Read = ReturnType<Following["call"]>;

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

  /** One answer of several: a lookup is followed, and any other revert stays the call's own. */
  const settled = (request: Request, revert: Revert.Unknown) =>
    within(client, hosts).pipe(
      Effect.flatMap((http) => reverted(http, request, 0, revert)),
      Effect.map((data): Result.Result<Hex.Hex, Revert.Unknown> => Result.succeed(data)),
      Effect.catchTag("RevertUnknown", (reverted) => Effect.succeed(Result.fail(reverted))),
    );

  return {
    call: (request) => Effect.flatMap(within(client, hosts), (http) => read(http, request, 0)),
    ...(callMany && {
      callMany: (requests: ReadonlyArray<Request>) =>
        Effect.flatMap(callMany(requests), (answers) =>
          Effect.forEach(
            answers,
            (answer, index) => {
              const request = requests[index];
              return Result.isSuccess(answer) || request === undefined
                ? Effect.succeed(answer)
                : settled(request, answer.failure);
            },
            { concurrency: Batch.CONCURRENCY },
          ),
        ),
    }),
  };
};
