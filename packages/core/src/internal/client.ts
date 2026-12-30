/**
 * What talks HTTP in this library talks through here: the `HttpClient` a program gives.
 */
import {
  Clock,
  Context,
  Effect,
  Exit,
  Fiber,
  Record,
  Redacted,
  References,
  Stream,
  Tracer,
} from "effect";
import { RequestInit } from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import { DecodeError, HttpClientError, type StatusCodeError } from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type { HttpClientResponse } from "effect/http/HttpClientResponse";

type Request = HttpClientRequest.HttpClientRequest;

/**
 * Says of the span of a request what came back, and ends it. `status` is `undefined` when nothing
 * did. `failure` is what the span fails with then, and with an error status.
 */
export type Answered = (status: number | undefined, failure: () => unknown) => void;

const untold: Answered = () => {};

/**
 * Where a redirect leads, in words, and `undefined` for an answer that is none: the host, and
 * nothing else of its address, which may hold a key. It is empty when nobody says where: a page is
 * told that there was a redirect, by the type of the answer or its status 0, and no more.
 *
 * What is asked here is for the server that was chosen: a transaction, a proposal, a name. So
 * `fetch` is told `redirect: "manual"`, and a redirect is a failure that says this. The word
 * "error" would say nothing, and Cloudflare Workers refuse it.
 */
const leadsTo = (status: number, location: string | undefined, from: string) => {
  if (status !== 0 && (status < 300 || status >= 400)) return undefined;
  if (location === undefined) return "";
  try {
    const { host } = new URL(location, from);
    return host === new URL(from).host ? "another of its URLs" : host;
  } catch {
    return "";
  }
};

/** What a node the program named did, when it redirects. The host is not said of a secret URL. */
export const notFollowed = (elsewhere: string, isSecret: boolean): string =>
  `redirects${elsewhere === "" || isSecret ? "" : ` to ${elsewhere}`}, and is not followed: give the URL it leads to`;

/**
 * A request in a span of its own, named by its method. Its attributes say where it goes, and never
 * the URL, which may hold a key. `span` is what the trace headers name, where there are any. There
 * is none when the program is not traced, or says so of this request.
 */
export const inSpan = <A, E>(
  request: Request,
  attributes: Record<string, string | number>,
  send: (answered: Answered, span?: Tracer.Span) => Effect.Effect<A, E>,
): Effect.Effect<A, E> =>
  Effect.withFiber((fiber) => {
    if (
      !fiber.getRef(References.TracerEnabled) ||
      fiber.getRef(Tracer.DisablePropagation) ||
      fiber.getRef(HttpClient.TracerDisabledWhen)(request)
    ) {
      return send(untold);
    }
    const options = {
      kind: "client",
      attributes: { "http.request.method": request.method, ...attributes },
    } as const;
    return Effect.useSpan(request.method, options, (span) =>
      Effect.withParentSpan(
        send((status, failure) => {
          if (status !== undefined) span.attribute("http.response.status_code", status);
          // an error status fails the span, as OpenTelemetry has it, whatever the body says, and
          // so does a redirect, which is not followed
          const failed = status === undefined || status < 200 || status >= 300;
          if (failed && status !== undefined) span.attribute("error.type", String(status));
          // It ends here, and not with what the request gives: a span keeps what it ends with, and
          // a server may repeat the URL in its answer.
          span.end(
            fiber.getRef(References.TracerTimingEnabled)
              ? fiber.getRef(Clock.Clock).currentTimeNanosUnsafe()
              : 0n,
            failed ? Exit.fail(failure()) : Exit.void,
          );
        }, span),
        span,
        { captureStackTrace: false },
      ),
    );
  });

/** A request: a GET, or a POST of `body`, which is JSON unless `headers` say otherwise. */
export const requestOf = (
  // a `URL` would have its query written again
  url: string,
  headers: Readonly<Record<string, string>>,
  body?: string,
): Request => {
  const to = body === undefined ? HttpClientRequest.get(url) : HttpClientRequest.post(url);
  const request = HttpClientRequest.setHeaders(to, headers);
  return body === undefined
    ? request
    : HttpClientRequest.bodyText(request, body, headers["content-type"] ?? "application/json");
};

/** What a server answered. */
export interface Answer {
  readonly status: number;
  /** By name, in lower case. */
  readonly headers: Readonly<Record<string, string | undefined>>;
  /** Where it leads, for a redirect that was not followed: see `leadsTo`. */
  readonly elsewhere: string | undefined;
  /** The body. Empty for a redirect: its page would repeat the URL it leads to. */
  readonly text: string;
}

/** What became of a request on its way out: a client may change it, and says it nowhere. */
export interface Sent {
  /** How many times it left: a client may send one again by itself. */
  times: number;
  /**
   * The secret headers it left with, the ones that the client of the program added too. They are those
   * that Effect hides in a trace, by the names of `Headers.CurrentRedactedNames`.
   */
  secrets?: () => Readonly<Record<string, Redacted.Redacted<string>>>;
}

/**
 * Sends a request and reads its answer, by `read` when it says how. The request is aborted when
 * nobody waits for it any more, its body included. `sent` is told each time it leaves.
 */
export type Ask = <E = never>(
  request: Request,
  read?: (response: HttpClientResponse) => Effect.Effect<string, HttpClientError | E>,
  sent?: Sent,
) => Effect.Effect<Answer, HttpClientError | E>;

/** What `fetch` is told beside a request, from what the program has it told. */
export type Told = (given: globalThis.RequestInit) => globalThis.RequestInit;

/** For the server that was chosen, and for no other: whatever the `RequestInit` of the program says. */
export const neverElsewhere: Told = (given) => ({ ...given, redirect: "manual" });

/**
 * A client may take an error status for a failure of its own, as `HttpClient.filterStatusOk` does.
 * The server answered all the same, and what it said is read here: a node reverts with a 500, and a
 * queue says 404 of what it does not have.
 */
const answering = (client: HttpClient.HttpClient): HttpClient.HttpClient =>
  HttpClient.transformResponse(
    client,
    Effect.catchIf(
      // a client may fail with what its type does not say
      ({ reason }: HttpClientError) => reason?._tag === "StatusCodeError",
      ({ reason }) => Effect.succeed((reason as StatusCodeError).response),
    ),
  );

/**
 * The client, which tells `sent` of each try, with what it leaves with: one that asks again prepares
 * the request again.
 */
const telling = (client: HttpClient.HttpClient, sent: Sent | undefined) =>
  sent === undefined
    ? client
    : HttpClient.mapRequestEffect(client, (request) =>
        Effect.withFiber(({ context }) => {
          sent.times++;
          sent.secrets = () => {
            const { headers } = Context.getOrUndefined(context, RequestInit) ?? {};
            const all = Headers.merge(
              Headers.fromInput(headers as Headers.Input | undefined),
              request.headers,
            );
            const named = Headers.redact(all, Context.get(context, Headers.CurrentRedactedNames));
            return Record.filter(named, Redacted.isRedacted) as Record<string, Redacted.Redacted>;
          };
          return Effect.succeed(request);
        }),
      );

/** With the span of the client off, since it holds the URL, and so are the trace headers with it. */
const untraced = <E>(asked: Effect.Effect<Answer, E>): Effect.Effect<Answer, E> =>
  Effect.provideService(asked, HttpClient.TracerDisabledWhen, () => true);

/** Thrown to stop a request that a client sends by itself, elsewhere than where it was told to. */
class Moved {
  readonly to: string;
  constructor(to: string) {
    this.to = to;
  }
}

/**
 * The same, for what is sent to one server and to no other. `HttpClient.followRedirects` follows a
 * redirect inside the client of the program: nothing here sees it, and nobody has checked where it
 * leads. But a client asks of every request, as it leaves, whether it is traced. One that goes
 * elsewhere than the first is stopped there, and the answer is the redirect. A client asks only
 * where tracing is on: it is, for requests that never are traced.
 */
const unmoved = <E>(asked: Effect.Effect<Answer, E>): Effect.Effect<Answer, E> =>
  Effect.suspend(() => {
    let from: string | undefined;
    const isUntraced = ({ url }: Request) => {
      from ??= url;
      if (url !== from) throw new Moved(url);
      return true;
    };
    return asked.pipe(
      Effect.provideService(HttpClient.TracerDisabledWhen, isUntraced),
      Effect.provideService(References.TracerEnabled, true),
      Effect.provideService(Tracer.DisablePropagation, false),
      Effect.catchDefect((defect) => {
        if (!(defect instanceof Moved)) return Effect.die(defect);
        // which redirect it was, the client does not say
        const status = 302;
        const elsewhere = leadsTo(status, defect.to, from!);
        return Effect.succeed<Answer>({
          status,
          headers: { location: defect.to },
          elsewhere,
          text: "",
        });
      }),
    );
  });

/** Lets go of an answer whose body nobody reads. Giving up what reads it aborts its request. */
const letGo = (response: HttpClientResponse) =>
  Effect.flatMap(Effect.forkChild(response.text, { startImmediately: true }), Fiber.interrupt);

/**
 * The way to ask of what is built here, with the client of the program: `untraced`, or `unmoved`.
 *
 * `told` is for a client that is the `fetch` of the platform. Any other gives a redirect as it
 * came, and has no `RequestInit` to read.
 */
export const asking = (
  told: Told,
  sending: typeof untraced = untraced,
): Effect.Effect<Ask, never, HttpClient.HttpClient> =>
  Effect.contextWith((built: Context.Context<HttpClient.HttpClient>) => {
    const client = HttpClient.mapRequestEffect(
      answering(Context.get(built, HttpClient.HttpClient)),
      (request) =>
        // Here, and not around the call: what is around it hides what the program gave to the layer
        // of its client. What is set lasts for this request: `provideService` below takes it back.
        Effect.withFiber((fiber) => {
          const given =
            Context.getOrUndefined(fiber.context, RequestInit) ??
            Context.getOrUndefined(built, RequestInit) ??
            {};
          fiber.setContext(Context.add(fiber.context, RequestInit, told(given)));
          return Effect.succeed(request);
        }),
    );
    const ask: Ask = (request, read = ({ text }) => text, sent) =>
      telling(client, sent)
        .execute(request)
        .pipe(
          Effect.flatMap((response) => {
            const { headers, status } = response;
            const elsewhere = leadsTo(status, headers["location"], request.url);
            const answer = (text: string): Answer => ({ status, headers, elsewhere, text });
            return elsewhere === undefined
              ? Effect.map(read(response), answer)
              : Effect.as(letGo(response), answer(""));
          }),
          sending,
        );
    return Effect.succeed(ask);
  });

/**
 * A body as text, for as long as `take` lets it be read: it is given the length of each piece in
 * bytes, before that is kept. What it fails with ends the reading, and closes the connection.
 */
export const textOf = <E>(
  { stream }: HttpClientResponse,
  take: (length: number) => Effect.Effect<void, E>,
): Effect.Effect<string, HttpClientError | E> =>
  Effect.suspend(() => {
    const decoder = new TextDecoder();
    let text = "";
    return stream.pipe(
      // an answer with no body, as a 204
      Stream.catchIf(
        ({ reason }) => reason._tag === "EmptyBodyError",
        () => Stream.empty,
      ),
      Stream.runForEach((chunk) =>
        Effect.map(take(chunk.length), () => {
          text += decoder.decode(chunk, { stream: true });
        }),
      ),
      Effect.map(() => text + decoder.decode()),
    );
  });

/**
 * How many bytes are read of an answer: 32 MiB. The longest there is, a hundred transactions of a
 * Safe that are each as large as a node takes one, has less. A server may never end one.
 */
const MOST = 32 * 1024 * 1024;

const upToMost = (response: HttpClientResponse): Effect.Effect<string, HttpClientError> =>
  Effect.suspend(() => {
    const { request } = response;
    let left = MOST;
    return textOf(response, (length) => {
      left -= length;
      if (left >= 0) return Effect.void;
      const description = "The answer is longer than 32 MiB";
      return Effect.fail(
        new HttpClientError({ reason: new DecodeError({ request, response, description }) }),
      );
    });
  });

/**
 * The same, for one server and no other, in a span that says of the request what `attributes` say.
 * What the client failed with is not in the span: it holds the URL. An answer is read up to
 * {@link MOST}, unless `read` says otherwise.
 */
export const askingInSpan = (
  told: Told,
): Effect.Effect<
  (attributes: Record<string, string | number>) => Ask,
  never,
  HttpClient.HttpClient
> =>
  Effect.map(
    asking(told, unmoved),
    (ask) =>
      (attributes): Ask =>
      (request, read = upToMost, sent) =>
        inSpan(request, attributes, (answered) =>
          ask(request, read, sent).pipe(
            Effect.tap(({ status }) =>
              Effect.sync(() => answered(status, () => `HTTP status ${status}`)),
            ),
            Effect.tapError(() => Effect.sync(() => answered(undefined, () => "No answer"))),
          ),
        ),
  );
