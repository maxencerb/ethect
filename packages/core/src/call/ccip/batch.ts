/**
 * A batch of offchain lookups, answered here. The Universal Resolver gathers
 * the lookups of the resolvers it asks into one, for a "batch gateway". Given
 * `x-batch-gateway:true` as its gateway, it leaves the batch to the client:
 * each query is asked of the gateways its own resolver named, and no server
 * in between sees them all.
 */
import { Effect, Result } from "effect";
import * as Abi from "../../abi/Abi.ts";
import * as Err from "../../contract/Err.ts";
import * as Hex from "../../primitives/Hex.ts";
import { ask, broken, isRefusal, type Query, unanswered, type Unanswered } from "./gateway.ts";
import type { Http } from "../../internal/http.ts";

/**
 * Named as the gateway of a lookup: it says the client answers the batch itself, by asking each
 * query of its own gateways. Without it, the batch goes to a server the contract names.
 */
export const LOCAL_BATCH = "x-batch-gateway:true";

/** A gateway of an offchain lookup answered with an HTTP error. */
export class HttpError extends Err.make("HttpError", {
  status: Abi.uint16,
  message: Abi.string,
}) {}

/** `query((address sender, string[] urls, bytes data)[])`: what a batch gateway is asked. */
const QUERY = "0xa780bab6";
const Queries = Abi.array(
  Abi.struct({ sender: Abi.address, urls: Abi.array(Abi.string), data: Abi.bytes }),
);

/** What a batch gateway answers: for each query, whether it failed, and its answer or its error. */
const Answers = [Abi.array(Abi.bool), Abi.array(Abi.bytes)] as const;

/** `Error(string)`: what a query that failed is answered with, unless a gateway gave an HTTP error. */
const ERROR = "0x08c379a0";

/** How many gateways are asked at once. */
export const CONCURRENCY = 16;

/** How deep a batch may hold another. */
const MAX_DEPTH = 4;

/**
 * What the contract is told of a query that failed, in the words viem tells it:
 * the same lookup is then the same `eth_call`, whoever makes it. Why it failed
 * is kept for the person who reads the failure.
 */
const TOLD = "HTTP request failed.";

/** A failure as the contract reads it: revert data. */
const errorData = ({ reason }: Unanswered): Effect.Effect<Hex.Hex> =>
  Effect.orElseSucceed(
    reason._tag !== "HttpStatus"
      ? Effect.map(Abi.encode(Abi.string, TOLD), (body) => Hex.concat(ERROR, body))
      : Effect.map(Abi.encode([Abi.uint16, Abi.string], [reason.status, TOLD]), (body) =>
          Hex.concat(HttpError.selector, body),
        ),
    (): Hex.Hex => ERROR,
  );

/** What a batch gateway would answer. */
export interface Answered {
  readonly response: Hex.Hex;
  /** Why each query got no answer from its gateways. A refusal is not among them: it is an answer. */
  readonly unanswered: ReadonlyArray<Unanswered>;
}

/** One query: asked of its gateways, or answered here in turn when it is itself a batch. */
const answerOne = (
  http: Http,
  query: Query,
  depth: number,
): Effect.Effect<Answered, Unanswered> => {
  if (!query.urls.includes(LOCAL_BATCH)) {
    return Effect.map(ask(http, query), (response) => ({ response, unanswered: [] }));
  }
  return depth + 1 < MAX_DEPTH
    ? answer(http, query.data, depth + 1)
    : Effect.fail(unanswered(`Batches of lookups are nested more than ${MAX_DEPTH} deep`));
};

/**
 * Answers a batch: each query from its own gateways, sixteen at a time. A
 * query that fails does not fail the batch: the contract is told, and judges.
 */
export const answer: (
  http: Http,
  callData: Hex.Hex,
  depth?: number,
) => Effect.Effect<Answered, Unanswered> = Effect.fnUntraced(function* (http, callData, depth = 0) {
  const queries = yield* Abi.decode(Queries, `0x${callData.slice(10)}`).pipe(
    Effect.filterOrFail(() => callData.startsWith(QUERY)),
    Effect.mapError(() =>
      broken("The contract asked for a batch of lookups that does not decode", callData),
    ),
  );
  const outcomes = yield* Effect.forEach(
    queries,
    (query) => Effect.result(answerOne(http, query, depth)),
    { concurrency: CONCURRENCY },
  );
  const responses = yield* Effect.forEach(outcomes, (outcome) =>
    Result.isSuccess(outcome)
      ? Effect.succeed(outcome.success.response)
      : errorData(outcome.failure),
  );
  const response = yield* Effect.mapError(
    Abi.encode(Answers, [outcomes.map(Result.isFailure), responses]),
    ({ message }) => broken(message, callData),
  );
  const failures = outcomes.flatMap((outcome) => {
    if (Result.isSuccess(outcome)) return outcome.success.unanswered;
    return isRefusal(outcome.failure) ? [] : [outcome.failure];
  });
  return { response, unanswered: failures };
});
