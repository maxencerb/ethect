import {
  Clock,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Request,
  RequestResolver,
  type Tracer,
} from "effect";
import type * as Fiber from "effect/Fiber";
import type { Http } from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import { type Answered, asking, inSpan } from "../internal/fetch.ts";
import type * as Chain from "../chain/Chain.ts";
import * as JsonRpc from "./jsonRpc.ts";
import { type Connector, located } from "./connector.ts";
import { type Error, Transport } from "./service.ts";
import type { HttpOptions as Options } from "./Transport.ts";
import { limited } from "./timeout.ts";
import { oneAnswer } from "./together.ts";
import { Apart } from "./apart.ts";
import { asked, attributesOf, headersOf, named, sealing, type Url, whyOf } from "./url.ts";

// Declared in the file of its module, `Transport`.
export type { HttpOptions as Options } from "./Transport.ts";

interface Call extends Request.Request<unknown, Error> {
  readonly method: string;
  readonly params: JsonRpc.Params;
}
const Call = Request.of<Call>();

/** What to run when nobody waits for a call any more, once it left. */
const left = new WeakMap<Call, () => void>();

/** A date as HTTP writes one: `Sun, 06 Nov 1994 08:49:37 GMT`. */
const httpDate = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * The wait a `Retry-After` header asks for: a number of seconds, in digits, or the date it ends.
 * Nothing when there is none, or when it is anything else.
 */
const retryAfter = (header: string | null | undefined): Effect.Effect<Pick<Http, "retryAfter">> => {
  if (header === null || header === undefined) return Effect.succeed({});
  if (/^\d{1,10}$/.test(header)) {
    return Effect.succeed({ retryAfter: Duration.seconds(Number(header)) });
  }
  const date = httpDate.test(header) ? Date.parse(header) : NaN;
  if (Number.isNaN(date)) return Effect.succeed({});
  return Effect.map(Clock.currentTimeMillis, (now) => ({
    retryAfter: Duration.millis(Math.max(0, date - now)),
  }));
};

/** A body on its way to the node, with every header it goes with. */
export interface Posting {
  readonly body: string;
  /** By name, in lower case. */
  readonly headers: Readonly<Record<string, string>>;
}

/** What a server answered. */
export interface Posted {
  readonly status: number;
  readonly retryAfter: string | null | undefined;
  readonly text: string;
  /** Whether another address answered, where the one that was asked sent the request to. */
  readonly redirected?: boolean;
}

/** A way to post: `fetch`, or the `HttpClient` of the program. It fails with what it met. */
export interface Post {
  readonly send: (url: string | URL, posting: Posting) => Effect.Effect<Posted, unknown>;
  /** Whether this one is told to make no span, beside what the tracer is told. */
  readonly isUntraced?: (fiber: Fiber.Fiber<unknown, unknown>, url: string | URL) => boolean;
}

/** Posts with `fetch`. */
export const fetching: Effect.Effect<Post> = Effect.map(asking, (ask) => ({
  send: (url, posting) =>
    ask(url, { method: "POST", ...posting }, async (response) => ({
      status: response.status,
      retryAfter: response.headers.get("retry-after"),
      text: await response.text(),
      redirected: response.redirected,
    })),
}));

/** What came back, as JSON, and the failure of whatever in it is not a JSON-RPC answer. */
interface Answer {
  readonly json: unknown;
  /** Reads a message of it, with the HTTP status it came with. */
  readonly read: (message: unknown) => JsonRpc.Message;
  readonly unanswered: () => Error;
}

/** The headers that say which trace a request is part of, W3C's and B3's. They name its span. */
const traceOf = ({ parent, sampled, spanId, traceId }: Tracer.Span) => ({
  b3: `${traceId}-${spanId}-${sampled ? "1" : "0"}${Option.match(parent, { onNone: () => "", onSome: (parent) => `-${parent.spanId}` })}`,
  traceparent: `00-${traceId.padStart(32, "0")}-${spanId}-${sampled ? "01" : "00"}`,
});

/**
 * The failure of an answer that is none, in words that say what came. They are added once `failure`
 * is sealed: they start as its body does, and a key that was cut in two is found no more.
 */
const saying = (failure: Error, redirected: boolean | undefined): Error => {
  if (failure._tag === "RpcError") return failure;
  const { cause, message, reason } = failure;
  const said = reason._tag === "HttpStatus" ? JsonRpc.startOf(reason.body) : "";
  const moved = redirected
    ? ". The server redirected the request, and a redirect may drop its body: give the URL it leads to"
    : "";
  if (said === "" && moved === "") return failure;
  return new TransportError({
    reason,
    message: `${message}${said === "" ? "" : `: ${said}`}${moved}`,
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
 * The layer of an HTTP transport, whatever its chain: the node at `url`, posted to as `posting`
 * says.
 */
export const over = <R>(
  url: Url | URL,
  options: Options,
  posting: Effect.Effect<Post, never, R>,
): Layer.Layer<Transport, never, R> =>
  Layer.effect(Transport)(
    Effect.gen(function* () {
      const { isUntraced, send: sent } = yield* posting;
      const seal = sealing(url, options.headers);
      const name = named(url);
      let nextId = 0;

      // Sends a request and returns what came back as JSON, with the failure of whatever in it
      // is not a JSON-RPC answer: the HTTP status when it is an error status, the body itself
      // otherwise. That failure is made once, when there is one: a batch shares it.
      const send = Effect.fnUntraced(function* (
        at: string | URL,
        posting: Posting,
        answered: Answered,
      ): Effect.fn.Return<Answer, Error> {
        const answer = yield* Effect.mapError(sent(at, posting), (cause) => {
          const why = whyOf(cause);
          return seal(
            new TransportError({
              reason: { _tag: "Unreachable" },
              message: `The HTTP request to ${name} failed${why === "" ? "" : `: ${why}`}`,
              cause,
            }),
          );
        });
        const { redirected, status, text } = answer;
        // An error status, kept with whatever error the body holds.
        const http =
          status >= 200 && status < 300
            ? undefined
            : { status, ...(yield* retryAfter(answer.retryAfter)) };
        let failure: Error | undefined;
        const unanswered = (): Error =>
          (failure ??= saying(
            seal(
              http === undefined
                ? JsonRpc.malformed(text)
                : new TransportError({
                    reason: { _tag: "HttpStatus", body: text, ...http },
                    message: `${name} answered with HTTP status ${status}`,
                  }),
            ),
            redirected,
          ));
        answered(status, unanswered);
        const json = yield* Effect.mapError(JsonRpc.parse(text), unanswered);
        return { read: (message: unknown) => JsonRpc.read(message, http), json, unanswered };
      });
      const attributes = attributesOf(url);
      const exchange = (body: string): Effect.Effect<Answer, Error> =>
        Effect.suspend(() => {
          // read at each request: what is secret is unwrapped here, and is not kept
          const at = asked(url);
          const headers = headersOf(at, options.headers);
          return inSpan(
            "POST",
            attributes,
            // The trace headers go only where `traceHeaders` says so. They are not the node's
            // business, and from a page the browser asks the node whether it takes them: many say
            // no, and the request is not sent.
            (answered, span) =>
              send(
                at.url,
                {
                  body,
                  headers:
                    options.traceHeaders === true && span !== undefined
                      ? { ...headers, ...traceOf(span) }
                      : headers,
                },
                answered,
              ),
            isUntraced && ((fiber) => isUntraced(fiber, at.url)),
          );
        });

      const written = (message: JsonRpc.Request) =>
        Effect.mapError(JsonRpc.stringify(message), seal);

      const single: Transport["Service"]["request"] = (method, params) => {
        const id = nextId++;
        return written(JsonRpc.request(id, method, params)).pipe(
          Effect.flatMap(exchange),
          Effect.flatMap(({ read, json, unanswered }) => {
            const message = read(json);
            if (message._tag !== "Answer") return Effect.fail(unanswered());
            // The error for a request the node could not read names none: it is about this one.
            // Ids are compared as text: a node may echo a number as a string.
            const names = message.id ?? (Exit.isFailure(message.outcome) ? id : undefined);
            if (names === id || names === String(id)) return Effect.mapError(message.outcome, seal);
            const failure = unanswered();
            return Effect.fail(
              failure._tag === "TransportError" && failure.reason._tag === "MalformedResponse"
                ? elsewhere(id, failure)
                : failure,
            );
          }),
        );
      };
      const within = limited({ name, timeout: options.timeout });
      if (options.batch === undefined) return Transport.of({ request: within(single) });

      // The outcome of each call of a batch, by its id as text.
      const outcomes = ({ read, json, unanswered }: Answer) => {
        if (!Array.isArray(json)) {
          // An error in place of the batch is the answer to every call in it.
          const message = read(json);
          const refusal: JsonRpc.Outcome =
            message._tag === "Answer" && Exit.isFailure(message.outcome)
              ? Exit.mapError(message.outcome, seal)
              : Exit.fail(unanswered());
          return () => refusal;
        }
        // Answers come back in any order, and a node may leave some out. One
        // that is not JSON-RPC only fails the call it names.
        const byId = new Map<string, JsonRpc.Outcome>();
        for (const element of json) {
          const message = read(element);
          if (message._tag === "Answer") {
            byId.set(String(message.id), Exit.mapError(message.outcome, seal));
          }
          if (message._tag === "Unreadable") {
            byId.set(String(message.id), Exit.fail(seal(JsonRpc.malformed(element))));
          }
        }
        return (id: string): JsonRpc.Outcome => byId.get(id) ?? Exit.fail(unanswered());
      };

      const { window, maxSize = 1000 } = options.batch;
      const resolver = RequestResolver.makeWith<Call>({
        batchKey: () => undefined,
        delay: window === undefined ? Effect.yieldNow : Effect.sleep(window),
        collectWhile: (entries) => entries.size < maxSize,
        runAll: Effect.fnUntraced(function* (entries) {
          // A call that cannot be written fails alone: the batch goes without it.
          const calls = new Map<string, Request.Entry<Call>>();
          const texts: Array<string> = [];
          for (const entry of entries) {
            const id = nextId++;
            const { method, params } = entry.request;
            const text = yield* Effect.exit(written(JsonRpc.request(id, method, params)));
            if (Exit.isFailure(text)) entry.completeUnsafe(text);
            else {
              calls.set(String(id), entry);
              texts.push(text.value);
            }
          }
          if (calls.size === 0) return;
          // The request is aborted once each of its calls was given up.
          const abandoned = Deferred.makeUnsafe<undefined>();
          let waited = calls.size;
          for (const { request } of calls.values()) {
            left.set(request, () => {
              if (--waited === 0) Deferred.doneUnsafe(abandoned, Exit.void as Exit.Exit<undefined>);
            });
          }
          const answer = yield* Effect.exit(
            Effect.raceFirst(
              Effect.map(exchange(`[${texts.join(",")}]`), outcomes),
              Deferred.await(abandoned),
            ),
          );
          const ended = Array.from(calls, ([id, entry]) => ({
            entry,
            outcome: Exit.isFailure(answer) ? answer : (answer.value?.(id) ?? Exit.interrupt()),
          }));
          // Said before a call goes on: it may be asked again at once.
          oneAnswer(ended.flatMap(({ outcome }) => Option.toArray(Exit.findErrorOption(outcome))));
          for (const { entry, outcome } of ended) entry.completeUnsafe(outcome);
        }),
      });
      return Transport.of({
        request: within((method, params) =>
          Effect.flatMap(Apart, (isApart) => {
            if (isApart) return single(method, params);
            const call = Call({ method, params });
            return Effect.onInterrupt(Effect.request(call, resolver), () =>
              Effect.sync(() => left.get(call)?.()),
            );
          }),
        ),
      });
    }),
  );

/** What a program with no URL for a chain may do in place of giving one. */
export const publicInstead =
  (verb: string) =>
  (chain: Chain.Any): string | undefined =>
    chain.rpc.http.length === 0
      ? undefined
      : `leave ${verb} out: a chain with no transport is read at its public URL`;

/** How the URL of an HTTP transport starts. */
export const schemes = "https://, or http://";

const connector = located({
  verb: "Transport.http",
  schemes,
  instead: publicInstead("Transport.http"),
});

/**
 * Transport: POSTs each call to `url` with the `fetch` of the platform, for the chain it is piped
 * into: `base.pipe(Transport.http(url))`. It needs nothing else.
 *
 * Another `fetch` is given with Effect's reference `FetchHttpClient.Fetch`, around the request or
 * to the layer. {@link httpClient} posts with an `HttpClient` of your own instead.
 *
 * A request has the header `content-type`, and those of `headers`. Each is a span, `POST`, with
 * the host, the port and the HTTP status, and never the URL. A failure names a `url` by its host.
 * One given as a `Redacted` is a secret: no failure holds it and no span does, host included.
 */
export const http = (url: Url | URL, options: Options = {}): Connector =>
  connector(url, over(url, options, fetching), options.timeout);
