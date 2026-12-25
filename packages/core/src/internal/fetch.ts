/**
 * What talks HTTP in this library talks through here: the `fetch` of the platform, or the one a
 * program gives in the reference `FetchHttpClient.Fetch` of Effect.
 */
import { Clock, Context, Effect, Exit, References, Tracer } from "effect";
import type * as Fiber from "effect/Fiber";
import { Fetch, RequestInit } from "effect/http/FetchHttpClient";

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
 * What is asked here is for the server that was chosen: a transaction, a proposal, a name. So a
 * redirect is asked for with `redirect: "manual"`, and is a failure that says this. The word
 * "error" would say nothing, and Cloudflare Workers refuse it.
 */
export const leadsTo = (
  status: number,
  location: string | null | undefined,
  from: string | URL,
): string | undefined => {
  if (status !== 0 && (status < 300 || status >= 400)) return undefined;
  if (location === null || location === undefined) return "";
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
 * is none when the program is not traced.
 */
export const inSpan = <A, E>(
  method: string,
  attributes: Record<string, string | number>,
  send: (answered: Answered, span?: Tracer.Span) => Effect.Effect<A, E>,
  isUntraced?: (fiber: Fiber.Fiber<unknown, unknown>) => boolean,
): Effect.Effect<A, E> =>
  Effect.withFiber((fiber) => {
    if (
      !fiber.getRef(References.TracerEnabled) ||
      fiber.getRef(Tracer.DisablePropagation) ||
      isUntraced?.(fiber) === true
    ) {
      return send(untold);
    }
    const options = {
      kind: "client",
      attributes: { "http.request.method": method, ...attributes },
    } as const;
    return Effect.useSpan(method, options, (span) =>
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

/**
 * Sends a request and reads its answer. The request is aborted when nobody waits for it any more,
 * its body included: `signal` says so to what reads it. It fails with what `fetch` or `read` failed
 * with.
 */
export type Ask = <A>(
  url: string | URL,
  init: globalThis.RequestInit,
  read: (response: Response, signal: AbortSignal) => Promise<A>,
) => Effect.Effect<A, unknown>;

/**
 * The way to ask of what is built here. The `fetch` is looked up at each request, as Effect's own
 * client does: the one around the request, else the one the layer was given, else that of the
 * platform as it is now, which a test may have replaced. So are the options of
 * `FetchHttpClient.RequestInit`, for what a request does not say itself. `defaults` are those of a
 * program that gives none.
 */
export const asking = (defaults?: globalThis.RequestInit): Effect.Effect<Ask> =>
  Effect.contextWith((given: Context.Context<never>) =>
    Effect.succeed<Ask>((url, init, read) =>
      Effect.withFiber((fiber) => {
        const found = <I, A>(key: Context.Key<I, A>): A | undefined =>
          Context.getOrUndefined(fiber.context, key) ?? Context.getOrUndefined(given, key);
        const fetch = found(Fetch) ?? globalThis.fetch;
        const options = { ...defaults, ...found(RequestInit), ...init };
        return Effect.tryPromise({
          try: async (signal) => read(await fetch(url, { ...options, signal }), signal),
          catch: (cause) => cause,
        });
      }),
    ),
  );

/**
 * The same, in a span that says of the request what `attributes` say. What `fetch` failed with is
 * not in the span: it may quote the URL.
 */
export const askingInSpan: Effect.Effect<(attributes: Record<string, string | number>) => Ask> =
  Effect.map(
    asking(),
    (ask) =>
      (attributes): Ask =>
      (url, init, read) =>
        inSpan(init.method ?? "GET", attributes, (answered) =>
          ask(url, init, async (response, signal) => {
            const answer = await read(response, signal);
            answered(response.status, () => `HTTP status ${response.status}`);
            return answer;
          }).pipe(Effect.tapError(() => Effect.sync(() => answered(undefined, () => "No answer")))),
        ),
  );
