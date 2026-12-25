import {
  Clock,
  type Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  type Tracer,
} from "effect";
import type * as Fiber from "effect/Fiber";
import type { Http } from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import { type Answered, asking, inSpan, leadsTo } from "../internal/fetch.ts";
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

/** A call of a batch, and how the fiber that waits for it goes on. */
interface Call {
  readonly method: string;
  readonly params: JsonRpc.Params;
  readonly resume: (outcome: JsonRpc.Outcome) => void;
}

/** Calls that share a request, from the first of them until each has its outcome. */
interface Batch {
  /** Those that somebody waits for. */
  readonly calls: Set<Call>;
  /** Interrupts what it is at: its window, then the request. */
  stop?: () => void;
}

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
  /** Empty for a redirect: its page would repeat the URL it leads to. */
  readonly text: string;
  /** Where it leads, for a redirect that was not followed: see `leadsTo`. */
  readonly elsewhere: string | undefined;
}

/** A way to post: `fetch`, or the `HttpClient` of the program. It fails with what it met. */
export interface Post {
  readonly send: (url: string | URL, posting: Posting) => Effect.Effect<Posted, unknown>;
  /** Whether this one is told to make no span, beside what the tracer is told. */
  readonly isUntraced?: (fiber: Fiber.Fiber<unknown, unknown>, url: string | URL) => boolean;
}

/** Posts with `fetch`. A redirect is not followed, unless `FetchHttpClient.RequestInit` says so. */
export const fetching: Effect.Effect<Post> = Effect.map(asking({ redirect: "manual" }), (ask) => ({
  send: (url, posting) =>
    ask(url, { method: "POST", ...posting }, async (response) => {
      const { headers, status } = response;
      const elsewhere = leadsTo(status, headers.get("location"), url);
      const retryAfter = headers.get("retry-after");
      if (elsewhere === undefined) {
        return { status, retryAfter, elsewhere, text: await response.text() };
      }
      // nobody reads it: the connection is free again
      await response.body?.cancel();
      return { status, retryAfter, elsewhere, text: "" };
    }),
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
      // the key of a secret URL may be in the host it leads to
      const to = (elsewhere: string) =>
        elsewhere === "" || Redacted.isRedacted(url) ? "" : ` to ${elsewhere}`;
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
        const { elsewhere, status, text } = answer;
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
                    message:
                      elsewhere === undefined
                        ? `${name} answered with HTTP status ${status}`
                        : `${name} redirects${to(elsewhere)}, and is not followed: give the URL it leads to`,
                  }),
            ),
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

      const write = (message: JsonRpc.Request) => Effect.mapError(JsonRpc.stringify(message), seal);

      const single: Transport["Service"]["request"] = (method, params) => {
        const id = nextId++;
        return write(JsonRpc.request(id, method, params)).pipe(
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
            byId.set(JsonRpc.keyOf(message.id), Exit.mapError(message.outcome, seal));
          }
          if (message._tag === "Unreadable") {
            byId.set(JsonRpc.keyOf(message.id), Exit.fail(seal(JsonRpc.malformed(element))));
          }
        }
        return (id: string): JsonRpc.Outcome => byId.get(id) ?? Exit.fail(unanswered());
      };

      const { window, maxSize = 1000 } = options.batch;
      const wait = window === undefined ? Effect.yieldNow : Effect.sleep(window);
      /** The batch that calls join. It takes no more once it leaves. */
      let open: Batch | undefined;

      const leave = Effect.fnUntraced(function* (batch: Batch) {
        if (open === batch) open = undefined;
        const { calls } = batch;
        // A call that cannot be written fails alone: the batch goes without it.
        const written: Array<readonly [id: string, call: Call]> = [];
        const texts: Array<string> = [];
        for (const call of Array.from(calls)) {
          const id = nextId++;
          const text = yield* Effect.exit(write(JsonRpc.request(id, call.method, call.params)));
          if (Exit.isSuccess(text)) {
            written.push([String(id), call]);
            texts.push(text.value);
          } else {
            calls.delete(call);
            call.resume(text);
          }
        }
        if (texts.length === 0) return;
        const answer = yield* Effect.exit(Effect.map(exchange(`[${texts.join(",")}]`), outcomes));
        const ended = written.map(([id, { resume }]) => ({
          resume,
          outcome: Exit.isFailure(answer) ? answer : answer.value(id),
        }));
        // Said before a call goes on: it may be asked again at once.
        oneAnswer(ended.flatMap(({ outcome }) => Option.toArray(Exit.findErrorOption(outcome))));
        for (const { outcome, resume } of ended) resume(outcome);
      });

      /** A batch is asked in the context of its first call, and in no fiber of a call. */
      const join = (context: Context.Context<never>, call: Call): Batch => {
        const batch: Batch = open ?? { calls: new Set() };
        batch.calls.add(call);
        const run = Effect.runCallbackWith(context);
        if (batch.calls.size >= maxSize) {
          batch.stop?.();
          open = undefined;
          batch.stop = run(leave(batch));
        } else if (open === undefined) {
          open = batch;
          batch.stop = run(
            Effect.andThen(
              wait,
              Effect.suspend(() => leave(batch)),
            ),
          );
        }
        return batch;
      };

      const together: Transport["Service"]["request"] = (method, params) =>
        Effect.contextWith((context: Context.Context<never>) =>
          Effect.callback<unknown, Error>((resume) => {
            const call: Call = { method, params, resume };
            const batch = join(context, call);
            return Effect.sync(() => {
              batch.calls.delete(call);
              if (batch.calls.size > 0) return;
              // Nobody waits for any of them: it does not leave, or its request is aborted.
              if (open === batch) open = undefined;
              batch.stop?.();
            });
          }),
        );

      return Transport.of({
        request: within((method, params) =>
          Effect.flatMap(Apart, (isApart) => (isApart ? single : together)(method, params)),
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
 * to the layer. {@link httpClient} posts with an `HttpClient` of your own instead. A redirect is a
 * failure, and is followed when `FetchHttpClient.RequestInit` says `redirect: "follow"`.
 *
 * A request has the header `content-type`, and those of `headers`. Each is a span, `POST`, with
 * the host, the port and the HTTP status, and never the URL. A failure names a `url` by its host.
 * One given as a `Redacted` is a secret: no failure holds it and no span does, host included.
 */
export const http = (url: Url | URL, options: Options = {}): Connector =>
  connector(url, over(url, options, fetching), options.timeout);
