import {
  Clock,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  References,
  Request,
  RequestResolver,
  Tracer,
} from "effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpTraceContext from "effect/http/HttpTraceContext";
import type { Http } from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import * as JsonRpc from "./jsonRpc.ts";
import { type Connector, located } from "./connector.ts";
import { type Error, Transport } from "./service.ts";
import type { HttpOptions as Options } from "./Transport.ts";
import { limited } from "./timeout.ts";
import { oneAnswer } from "./together.ts";
import { Apart } from "./apart.ts";
import { attributesOf, named, reveal, sealing, type Url } from "./url.ts";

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

/** Sends a request, and says of its span what came back. */
type Send = (
  request: HttpClientRequest.HttpClientRequest,
  answered: (status: number, failure: () => Error) => void,
) => Effect.Effect<Answer, Error>;

/** What came back, as JSON, and the failure of whatever in it is not a JSON-RPC answer. */
interface Answer {
  readonly json: unknown;
  /** Reads a message of it, with the HTTP status it came with. */
  readonly read: (message: unknown) => JsonRpc.Message;
  readonly unanswered: () => Error;
}

const untold = () => {};

/**
 * A request in a span of its own, `POST`. The one the client records is off: it holds the URL,
 * with the key that is in it. This one says the host.
 *
 * The trace headers name this span, and go only where `traced` says so. The ones the client
 * adds by default are not the node's business, and from a page the browser asks the node
 * whether it takes them: many say no, and the request is not sent.
 */
const inSpan = (attributes: Record<string, string | number>, traced: boolean, send: Send) => {
  const options = {
    kind: "client",
    attributes: { "http.request.method": "POST", ...attributes },
  } as const;
  return (request: HttpClientRequest.HttpClientRequest): Effect.Effect<Answer, Error> =>
    Effect.withFiber((fiber) => {
      if (
        !fiber.getRef(References.TracerEnabled) ||
        fiber.getRef(Tracer.DisablePropagation) ||
        fiber.getRef(HttpClient.TracerDisabledWhen)(request)
      ) {
        return send(request, untold);
      }
      return Effect.useSpan("POST", options, (span) =>
        Effect.withParentSpan(
          send(
            traced
              ? HttpClientRequest.setHeaders(request, HttpTraceContext.toHeaders(span))
              : request,
            (status, failure) => {
              span.attribute("http.response.status_code", status);
              // an error status fails the span, as OpenTelemetry has it, whatever the body says
              const failed = status >= 400;
              if (failed) span.attribute("error.type", String(status));
              // It ends here, and not with what the request gives: a span keeps what it ends
              // with, and a node may repeat the URL in its answer.
              span.end(
                fiber.getRef(References.TracerTimingEnabled)
                  ? fiber.getRef(Clock.Clock).currentTimeNanosUnsafe()
                  : 0n,
                failed ? Exit.fail(failure()) : Exit.void,
              );
            },
          ),
          span,
          { captureStackTrace: false },
        ),
      );
    });
};

/**
 * The layer of the HTTP transport: the node at `url`, whatever its chain. `http` gives it to
 * a chain.
 */
export const layer = (
  url: Url | URL,
  options: Options = {},
): Layer.Layer<Transport, never, HttpClient.HttpClient> =>
  Layer.effect(Transport)(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const seal = sealing(url);
      const name = named(url);
      let nextId = 0;

      // Sends a request and returns what came back as JSON, with the failure of whatever in it
      // is not a JSON-RPC answer: the HTTP status when it is an error status, the body itself
      // otherwise. That failure is made once, when there is one: a batch shares it.
      const send: Send = Effect.fnUntraced(function* (request, answered) {
        const [{ status, headers }, text] = yield* client.execute(request).pipe(
          Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
          Effect.flatMap((response) => Effect.all([Effect.succeed(response), response.text])),
          Effect.mapError((cause) =>
            seal(
              new TransportError({
                reason: { _tag: "Unreachable" },
                message: `The HTTP request to ${name} failed`,
                cause,
              }),
            ),
          ),
        );
        // An error status, kept with whatever error the body holds.
        const http =
          status >= 200 && status < 300
            ? undefined
            : { status, ...(yield* retryAfter(headers["retry-after"])) };
        let failure: Error | undefined;
        const unanswered = (): Error =>
          (failure ??= seal(
            http === undefined
              ? JsonRpc.malformed(text)
              : new TransportError({
                  reason: { _tag: "HttpStatus", body: text, ...http },
                  message: `${name} answered with HTTP status ${status}`,
                }),
          ));
        answered(status, unanswered);
        const json = yield* Effect.mapError(JsonRpc.parse(text), unanswered);
        return { read: (message: unknown) => JsonRpc.read(message, http), json, unanswered };
      });
      const post = inSpan(attributesOf(url), options.traceHeaders === true, send);

      const exchange = (body: string) =>
        Effect.suspend(() =>
          post(
            HttpClientRequest.post(reveal(url)).pipe(
              HttpClientRequest.bodyText(body, "application/json"),
            ),
          ),
        );

      const written = (message: JsonRpc.Request) =>
        Effect.mapError(JsonRpc.stringify(message), seal);

      const single: Transport["Service"]["request"] = (method, params) =>
        written(JsonRpc.request(nextId++, method, params)).pipe(
          Effect.flatMap(exchange),
          Effect.flatMap(({ read, json, unanswered }) => {
            const message = read(json);
            return message._tag === "Answer"
              ? Effect.mapError(message.outcome, seal)
              : Effect.fail(unanswered());
          }),
        );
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

/**
 * Transport: POSTs each call to `url`, for the chain it is piped into:
 * `base.pipe(Transport.http(url))`.
 *
 * It uses the `HttpClient` in context, so the runtime's client (fetch, undici)
 * and everything set on it (headers, retries, a proxy) apply. A request carries nothing that
 * a browser asks the node about first: it has no trace headers, unless `traceHeaders` says
 * otherwise.
 *
 * Each request is a span, `POST`, with the host, the port and the HTTP status, and never the
 * URL. A failure names a `url` by its host. One given as a `Redacted` is a secret: no failure
 * holds it and no span does, host included.
 */
export const http = (url: Url | URL, options: Options = {}): Connector<HttpClient.HttpClient> =>
  connector(url, layer(url, options), options.timeout);

/** How the URLs of this transport start. */
export const schemes = "https://, or http://";

const connector = located({
  verb: "Transport.http",
  schemes,
  instead: (chain) =>
    chain.rpc.http.length === 0
      ? undefined
      : "leave Transport.http out: a chain with no transport is read at its public URL",
});
