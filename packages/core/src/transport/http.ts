import { Clock, Duration, Effect, Exit, Layer, Redacted } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type { HttpClientResponse } from "effect/http/HttpClientResponse";
import * as HttpTraceContext from "effect/http/HttpTraceContext";
import type { Http } from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import {
  type Answered,
  asking,
  inSpan,
  notFollowed,
  requestOf,
  type Sent,
  type Told,
} from "../internal/client.ts";
import { textWithin } from "../internal/within.ts";
import * as JsonRpc from "./jsonRpc.ts";
import { type Batching, batched } from "./batched.ts";
import { type Connector, located } from "./connector.ts";
import { isHeld, isRead } from "./methods.ts";
import { type Error, Transport } from "./service.ts";
import type { HttpOptions as Options } from "./Transport.ts";
import { limited } from "./timeout.ts";
import { Apart } from "./apart.ts";
import { goingTo } from "./nodes.ts";
import {
  asked,
  attributesOf,
  cleaning,
  headersOf,
  named,
  sealing,
  type Url,
  whyOf,
} from "./url.ts";

// Declared in the file of its module, `Transport`.
export type { HttpOptions as Options } from "./Transport.ts";

/** A date as HTTP writes one: `Sun, 06 Nov 1994 08:49:37 GMT`. */
const httpDate = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * The wait a `Retry-After` header asks for: a number of seconds, in digits, or the date it ends.
 * Nothing when there is none, or when it is anything else.
 */
const retryAfter = (header: string | undefined): Effect.Effect<Pick<Http, "retryAfter">> => {
  if (header === undefined) return Effect.succeed({});
  if (/^\d{1,10}$/.test(header)) {
    return Effect.succeed({ retryAfter: Duration.seconds(Number(header)) });
  }
  const date = httpDate.test(header) ? Date.parse(header) : NaN;
  if (Number.isNaN(date)) return Effect.succeed({});
  return Effect.map(Clock.currentTimeMillis, (now) => ({
    retryAfter: Duration.millis(Math.max(0, date - now)),
  }));
};

/**
 * How many bytes of an answer are read when nothing is said: 256 MiB. Reth sends 160 MiB at most, and
 * the gateways that say a limit no more: it is for a trace of a whole block. A text has 512 MiB at most
 * in V8.
 */
const MOST = 2 ** 28;

/** `fetch` follows no redirect, unless the `RequestInit` of the program says so. */
const told: Told = (given) => ({ redirect: "manual", ...given });

/** What came back, as JSON, and the failure of whatever in it is not a JSON-RPC answer. */
export interface Answer {
  readonly json: unknown;
  /** Reads a message of it, with the HTTP status it came with. */
  readonly read: (message: unknown) => JsonRpc.Message;
  readonly unanswered: () => Error;
}

/**
 * The failure of an answer that is none, in words that say what came. They are added once `failure`
 * is sealed: they start as its body does, and a key that was cut in two is found no more.
 */
const saying = (failure: Error): Error => {
  if (failure._tag === "RpcError") return failure;
  const { cause, message, reason } = failure;
  const said = reason._tag === "HttpStatus" ? JsonRpc.startOf(reason.body) : "";
  if (said === "") return failure;
  return new TransportError({
    reason,
    message: `${message}: ${said}`,
    // a failure that had no cause gets none
    ...(cause === undefined ? {} : { cause }),
  });
};

/** The failure of an answer to another request, such as one a cache gave out twice. */
const elsewhere = (id: number, { reason }: TransportError) =>
  new TransportError({
    reason,
    message: `The answer is to another request: its id is not ${id}, the one that was asked`,
  });

/**
 * The failure of `method`, when the client of the program sent it more than once by itself: it is
 * of the last try alone, and nobody saw what became of those before. A node may have taken a
 * transaction, and refuse the same one at the door. What only reads fails as it did.
 */
const repeated = (method: string, { times }: Sent, name: string, failure: Error): Error =>
  times < 2 || failure.reason._tag === "Unreachable" || isRead(method) || isHeld(method)
    ? failure
    : new TransportError({
        reason: { _tag: "Unreachable" },
        message: `The HttpClient sent ${method} ${times} times to ${name}, which may have it. The last answer: ${failure.message}`,
        cause: failure,
      });

/**
 * The layer of an HTTP transport, whatever its chain: the node at `url`, asked with the client of
 * the program. `batching` is `batched`, for the calls that `options.batch` sends together. It is
 * `undefined` where nobody can give options, and the program then ships none of it.
 */
export const over = (
  url: Url | URL,
  options: Options,
  batching: Batching | undefined,
): Layer.Layer<Transport, never, HttpClient.HttpClient> =>
  Layer.effect(Transport)(
    Effect.gen(function* () {
      const ask = yield* asking(told);
      const name = named(url);
      const seal = sealing(url, options.headers);
      /** Every header of a request that is secret: the client of the program may add some of its own. */
      const secretOf = (sent: Sent | undefined) => ({ ...options.headers, ...sent?.secrets?.() });
      /** Makes safe to write what came of a request that was sent. */
      const sealed = (sent: Sent) => (error: Error) => sealing(url, secretOf(sent))(error);
      /** The last one that was sent. */
      let last: Sent | undefined;
      const node = { name, clean: (answer: unknown) => cleaning(url, secretOf(last))(answer) };
      const most = options.maxAnswerBytes ?? MOST;
      const read = (response: HttpClientResponse) =>
        Effect.flatMap(textWithin(response, most), (text) =>
          text === undefined
            ? new TransportError({
                reason: { _tag: "MalformedResponse", body: undefined },
                message: `${name} answered with more than ${most} bytes, the most that is read: maxAnswerBytes says how many`,
              })
            : Effect.succeed(text),
        );
      // the key of a secret URL may be in the host it leads to
      let nextId = 0;

      // Sends a request and returns what came back as JSON, with the failure of whatever in it
      // is not a JSON-RPC answer: the HTTP status when it is an error status, the body itself
      // otherwise. That failure is made once, when there is one: a batch shares it.
      const send = Effect.fnUntraced(function* (
        request: HttpClientRequest.HttpClientRequest,
        answered: Answered,
        sent: Sent,
      ): Effect.fn.Return<Answer, Error> {
        const answer = yield* Effect.mapError(ask(request, read, sent), (cause) => {
          if (cause instanceof TransportError) return cause;
          const why = whyOf(cause);
          return sealed(sent)(
            new TransportError({
              reason: { _tag: "Unreachable" },
              message: `The HTTP request to ${name} failed${why === "" ? "" : `: ${why}`}`,
              cause,
            }),
          );
        });
        const { elsewhere, status, text } = answer;
        // An error status, kept with whatever error the body holds.
        const http =
          status >= 200 && status < 300
            ? undefined
            : { status, ...(yield* retryAfter(answer.headers["retry-after"])) };
        let failure: Error | undefined;
        const unanswered = (): Error =>
          (failure ??= saying(
            sealed(sent)(
              http === undefined
                ? JsonRpc.malformed(text)
                : new TransportError({
                    reason: { _tag: "HttpStatus", body: text, ...http },
                    message:
                      elsewhere === undefined
                        ? `${name} answered with HTTP status ${status}`
                        : `${name} ${notFollowed(elsewhere, Redacted.isRedacted(url))}`,
                  }),
            ),
          ));
        answered(status, unanswered);
        const json = yield* Effect.mapError(JsonRpc.parse(text), unanswered);
        return { read: (message: unknown) => JsonRpc.read(message, http), json, unanswered };
      });
      const attributes = attributesOf(url);
      const exchange = (body: string, sent: Sent): Effect.Effect<Answer, Error> =>
        Effect.suspend(() => {
          last = sent;
          // read at each request: what is secret is unwrapped here, and is not kept
          const at = asked(url);
          const request = requestOf(String(at.url), headersOf(at, options.headers), body);
          // The trace headers go only where `traceHeaders` says so. They are not the node's
          // business, and from a page the browser asks the node whether it takes them: many say
          // no, and the request is not sent.
          return inSpan(request, attributes, (answered, span) =>
            send(
              options.traceHeaders === true && span !== undefined
                ? HttpClientRequest.setHeaders(request, HttpTraceContext.toHeaders(span))
                : request,
              answered,
              sent,
            ),
          );
        });

      const write = (message: JsonRpc.Request) => Effect.mapError(JsonRpc.stringify(message), seal);

      const single: Transport["Service"]["request"] = (method, params) => {
        const id = nextId++;
        const sent: Sent = { times: 0 };
        return write(JsonRpc.request(id, method, params)).pipe(
          Effect.flatMap((body) => exchange(body, sent)),
          Effect.flatMap(({ read, json, unanswered }) => {
            const message = read(json);
            if (message._tag !== "Answer") return Effect.fail(unanswered());
            // The error for a request the node could not read names none: it is about this one.
            // Ids are compared as text: a node may echo a number as a string.
            const names = message.id ?? (Exit.isFailure(message.outcome) ? id : undefined);
            if (names === id || names === String(id)) {
              return Effect.mapError(message.outcome, sealed(sent));
            }
            const failure = unanswered();
            return Effect.fail(
              failure._tag === "TransportError" && failure.reason._tag === "MalformedResponse"
                ? elsewhere(id, failure)
                : failure,
            );
          }),
          Effect.mapError((failure) => repeated(method, sent, name, failure)),
        );
      };
      const within = limited({ name, timeout: options.timeout });
      if (options.batch === undefined || batching === undefined) {
        return goingTo({ request: within(single) }, node);
      }
      const together = batching(options.batch, {
        nextId: () => nextId++,
        write,
        exchange,
        failing: (method, sent, failure) => repeated(method, sent, name, failure),
        sealed,
      });
      const request: typeof single = (method, params) =>
        Effect.flatMap(Apart, (isApart) => (isApart ? single : together)(method, params));
      return goingTo({ request: within(request) }, node);
    }),
  );

/** How the URL of an HTTP transport starts. */
export const schemes = "https://, or http://";

const connector = located({ kind: "http", schemes });

/**
 * Transport: POSTs each call to a node, for the chain it is piped into: the one at `url`,
 * `base.pipe(Transport.http(url))`, or the one that the chain names, `base.pipe(Transport.http())`.
 *
 * It asks with the `HttpClient` in context: `FetchHttpClient.layer` in a page and anywhere else, or
 * the one of your platform, such as `NodeHttpClient.layerUndici`. What is set on that client, such
 * as a proxy or a header, applies to each request, and a retry of it comes before those of
 * `Transport.Retries`.
 *
 * A redirect is a failure: it would give your key and your transaction to another host. `fetch`
 * follows one when `FetchHttpClient.RequestInit` says `redirect: "follow"`.
 *
 * A request has the header `content-type`, and those of `headers`. Each is a span, `POST`, with
 * the host, the port and the HTTP status, and never the URL. A failure names a `url` by its host.
 * One given as a `Redacted` is a secret: no failure holds it and no span does, host included.
 */
export const http: {
  /**
   * Transport: POSTs each call to the node that the chain names, the first URL of its `rpc.http`:
   * `mainnet.pipe(Transport.http())`, or `[mainnet, base].map(Transport.http())`.
   *
   * A chain of your own names yours. One of `@ethect/core/chains` names a public node: somebody else
   * runs it, takes few requests and sees all of them. The layer of a chain that names none fails with
   * `TransportUnknownChain`.
   *
   * It asks with the `HttpClient` in context, such as `FetchHttpClient.layer`.
   */
  (): Connector<HttpClient.HttpClient>;
  /**
   * Transport: POSTs each call to `url`, for the chain it is piped into:
   * `base.pipe(Transport.http(url))`.
   *
   * It asks with the `HttpClient` in context, such as `FetchHttpClient.layer`. A failure names `url` by
   * its host. One given as a `Redacted` is a secret: no failure holds it and no span does.
   */
  (url: Url | URL, options?: Options): Connector<HttpClient.HttpClient>;
} = (...given: [] | [url: Url | URL, options?: Options | undefined]) => {
  // counted, and not looked at: a URL that is `undefined` was meant to be one
  if (given.length === 0) return connector.own((url) => over(url, {}, undefined));
  const [url, options = {}] = given;
  return connector.at(url, over(url, options, batched), options.timeout);
};
