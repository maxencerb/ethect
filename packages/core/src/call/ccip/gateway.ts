/** The gateways of an offchain lookup (EIP-3668): asked in order, until one answers. */
import { Effect, Predicate, Result } from "effect";
import type { Reason } from "../../errors/TransportError.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import { type Http, jsonOf, MAX_URL, send, TOO_LONG } from "../../internal/http.ts";

/** What a contract asks of gateways: who asks, where, and what. */
export interface Query {
  readonly sender: Address.Address;
  readonly urls: ReadonlyArray<string>;
  readonly data: Hex.Hex;
}

/** Why a lookup has no answer. Whoever follows lookups says it as its own error. */
export interface Unanswered {
  readonly _tag: "Unanswered";
  /** Whose doing it is: a gateway's, or the contract's, which asked for what it may not. */
  readonly by: "gateway" | "contract";
  /** `HttpStatus` when a gateway answered with an error, `MalformedResponse` when with no hex. */
  readonly reason: Reason;
  /** Which gateway, and why. */
  readonly message: string;
}

/** A gateway that gave no answer. */
export const unanswered = (
  message: string,
  reason: Reason = { _tag: "Unreachable" },
): Unanswered => ({ _tag: "Unanswered", by: "gateway", reason, message });

/** A contract that asked for what it may not, with the data it asked it with. */
export const broken = (message: string, body: Hex.Hex): Unanswered => ({
  _tag: "Unanswered",
  by: "contract",
  reason: { _tag: "MalformedResponse", body },
  message,
});

/**
 * Whether a gateway refused the request (a 4xx), as opposed to failing to
 * answer it. EIP-3668 tells the two apart: after a refusal no other gateway
 * is asked. A 429 is none, though the EIP has it with the others: "too many requests" says
 * nothing of what was asked, and a name would be told to have no address.
 */
export const isRefusal = ({ reason }: Unanswered): boolean =>
  reason._tag === "HttpStatus" &&
  reason.status >= 400 &&
  reason.status < 500 &&
  reason.status !== 429;

/** The longest text of a contract or of a gateway that a message repeats. */
const MAX_TEXT = 200;

/**
 * That text, as a message repeats it: cut when it is long, and with a space for each control
 * character, which a terminal would obey. These are words to read, and no value that was refused:
 * `quoted` of `internal/quoted.ts` would write their line breaks as codes.
 */
const quoted = (text: string): string =>
  (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text).replace(/\p{Cc}/gu, " ");

/** A gateway as a message names it: its URL as the contract wrote it. */
const named = (url: string): string => `The gateway ${quoted(url)}`;

/** What a gateway says of its failure: `{ "message": "…" }` as JSON, as EIP-3668 has it. */
const said = (json: boolean, body: string): string => {
  const parsed = json ? jsonOf(body) : undefined;
  const message = Predicate.hasProperty(parsed, "message") ? parsed.message : undefined;
  return typeof message === "string" ? `: ${quoted(message)}` : "";
};

/**
 * The bytes a gateway answered: `{ "data": "0x…" }`, or the hex alone when the body is not JSON.
 */
const dataOf = (json: boolean, body: string): Hex.Hex | undefined => {
  const parsed = json ? jsonOf(body) : { data: body };
  const data = Predicate.hasProperty(parsed, "data") ? parsed.data : undefined;
  return Hex.isHex(data) && data.length % 2 === 0 ? data : undefined;
};

/**
 * A template with the values of a query in it, or nothing when that is longer than a URL that is
 * asked. A contract writes both: a thousand places for a long text would fill the memory.
 */
const filled = (url: string, { sender, data }: Query): string | undefined => {
  if (url.length > MAX_URL) return undefined;
  const places = url.split("{data}").length - 1;
  return url.length + places * data.length > MAX_URL
    ? undefined
    : url.replaceAll("{sender}", sender).replaceAll("{data}", data);
};

/**
 * One gateway. A template with `{data}` is a GET, with `{sender}` and `{data}`
 * replaced. Any other is a POST of `{ data, sender }`.
 */
const askOne = Effect.fnUntraced(function* (
  http: Http,
  url: string,
  query: Query,
): Effect.fn.Return<Hex.Hex, Unanswered> {
  const { sender, data } = query;
  const target = filled(url, query);
  const posted = url.includes("{data}") ? {} : { body: { data, sender } };
  const { status, json, body } = yield* Effect.mapError(
    target === undefined ? Effect.fail(TOO_LONG) : send(http, target, posted),
    (reason) => unanswered(`${named(url)} gave no answer: ${reason}`),
  );
  const start = body.slice(0, MAX_TEXT);
  if (status < 200 || status >= 300) {
    const message = `${named(url)} answered with HTTP status ${status}${said(json, body)}`;
    return yield* Effect.fail(unanswered(message, { _tag: "HttpStatus", status, body: start }));
  }
  const answered = dataOf(json, body);
  return answered === undefined
    ? yield* Effect.fail(
        unanswered(`${named(url)} answered what is not hex`, {
          _tag: "MalformedResponse",
          body: start,
        }),
      )
    : answered;
});

/**
 * Asks the gateways of a query, in the order the contract gave them. A 4xx
 * answer stops there. A 429, a 5xx, an answer that is not hex, a timeout or an answer
 * too large goes on to the next.
 */
export const ask: (http: Http, query: Query) => Effect.Effect<Hex.Hex, Unanswered> =
  Effect.fnUntraced(function* (http, query) {
    let last = unanswered("The offchain lookup names no gateway");
    for (const url of query.urls) {
      const outcome = yield* Effect.result(askOne(http, url, query));
      if (Result.isSuccess(outcome)) return outcome.success;
      last = outcome.failure;
      if (isRefusal(last)) break;
    }
    return yield* Effect.fail(last);
  });
