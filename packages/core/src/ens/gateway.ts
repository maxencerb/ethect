/** The gateways of an offchain lookup (EIP-3668): asked in order, until one answers. */
import { Effect, Predicate, Result } from "effect";
import type * as Address from "../primitives/Address.ts";
import * as Hex from "../primitives/Hex.ts";
import { type Http, jsonOf, send } from "./http.ts";

/** What a contract asks of gateways: who asks, where, and what. */
export interface Query {
  readonly sender: Address.Address;
  readonly urls: ReadonlyArray<string>;
  readonly data: Hex.Hex;
}

/** Why the gateways gave no answer. */
export interface Unanswered {
  /** The HTTP status, when a gateway answered with an error. */
  readonly status?: number;
  /** Which gateway, and why. */
  readonly message: string;
}

/**
 * Whether a gateway refused the request (a 4xx), as opposed to failing to
 * answer it. EIP-3668 tells the two apart: after a refusal no other gateway
 * is asked.
 */
export const isRefusal = ({ status }: Unanswered): boolean =>
  status !== undefined && status >= 400 && status < 500;

/** The longest text of a contract or of a gateway that a message repeats. */
const MAX_TEXT = 200;

/** A gateway as a message names it: its URL as the contract wrote it, cut when it is long. */
const named = (url: string): string =>
  `The gateway ${url.length > MAX_TEXT ? `${url.slice(0, MAX_TEXT)}…` : url}`;

/** What a gateway says of its failure: `{ "message": "…" }`, as EIP-3668 has it. */
const said = (body: string): string => {
  const json = jsonOf(body);
  const message = Predicate.hasProperty(json, "message") ? json.message : undefined;
  return typeof message === "string" ? `: ${message.slice(0, MAX_TEXT)}` : "";
};

/** The bytes a gateway answered: `{ "data": "0x…" }`, or the hex alone when the body is not JSON. */
const dataOf = (json: boolean, body: string): Hex.Hex | undefined => {
  const parsed = json ? jsonOf(body) : { data: body };
  const data = Predicate.hasProperty(parsed, "data") ? parsed.data : undefined;
  return Hex.isHex(data) && data.length % 2 === 0 ? data : undefined;
};

/**
 * One gateway. A template with `{data}` is a GET, with `{sender}` and `{data}`
 * replaced. Any other is a POST of `{ data, sender }`.
 */
const askOne = (
  http: Http,
  url: string,
  { sender, data }: Query,
): Effect.Effect<Hex.Hex, Unanswered> =>
  Effect.gen(function* () {
    const target = url.replace("{sender}", sender).replace("{data}", data);
    const body = url.includes("{data}") ? undefined : { data, sender };
    const answer = yield* Effect.mapError(send(http, target, body), (reason) => ({
      message: `${named(url)} gave no answer: ${reason}`,
    }));
    if (answer.status < 200 || answer.status >= 300) {
      return yield* Effect.fail({
        status: answer.status,
        message: `${named(url)} answered with HTTP status ${answer.status}${said(answer.body)}`,
      });
    }
    const answered = dataOf(answer.json, answer.body);
    return answered === undefined
      ? yield* Effect.fail({ message: `${named(url)} answered what is not hex` })
      : answered;
  });

/**
 * Asks the gateways of a query, in the order the contract gave them. A 4xx
 * answer stops there. A 5xx, an answer that is not hex, a timeout or an answer
 * too large goes on to the next.
 */
export const ask = (http: Http, query: Query): Effect.Effect<Hex.Hex, Unanswered> =>
  Effect.gen(function* () {
    let last: Unanswered = { message: "The offchain lookup names no gateway" };
    for (const url of query.urls) {
      const outcome = yield* Effect.result(askOne(http, url, query));
      if (Result.isSuccess(outcome)) return outcome.success;
      last = outcome.failure;
      if (isRefusal(last)) break;
    }
    return yield* Effect.fail(last);
  });
