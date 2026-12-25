import { Effect, Layer } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";

/** What a fake server is asked: the request, as `fetch` was given it. */
export interface Asked {
  readonly url: string;
  readonly init: RequestInit;
  /** The headers, by name in lower case. */
  readonly headers: Readonly<Record<string, string>>;
  /** The body, as text. */
  readonly body: string;
}

/**
 * Effect's client over `fetch`, and the `fetch` itself for one that is given beside. It is a client
 * of its own: a layer kept in a constant is built once for a whole program, with the first `fetch`.
 */
export const over = (fetch: typeof globalThis.fetch): Layer.Layer<HttpClient.HttpClient> =>
  Layer.provideMerge(
    Layer.fresh(FetchHttpClient.layer),
    Layer.succeed(FetchHttpClient.Fetch)(fetch),
  );

/**
 * Effect's client over a `fetch` that answers every request with `answer`, run in the context of
 * the test: on its clock, and interrupted when the request is aborted. A failure of it is a network
 * failure: no response at all. No request leaves the process.
 */
export const make = (
  answer: (asked: Asked) => Effect.Effect<Response, unknown>,
): Layer.Layer<HttpClient.HttpClient> =>
  Layer.unwrap(
    Effect.map(Effect.context<never>(), (context) =>
      over((input: RequestInfo | URL, init = {}) => {
        const asked: Asked = {
          url: input instanceof Request ? input.url : String(input),
          init,
          headers: Object.fromEntries(new Headers(init.headers)),
          body:
            init.body instanceof Uint8Array
              ? new TextDecoder().decode(init.body)
              : ((init.body as string | null | undefined) ?? ""),
        };
        return Effect.runPromiseWith(context)(
          answer(asked),
          init.signal ? { signal: init.signal } : undefined,
        );
      }),
    ),
  );

/** The answer of a page to a redirect: it is told that there was one, and nothing of it. */
export const opaque = () =>
  Object.defineProperties(new Response(null), {
    status: { value: 0 },
    type: { value: "opaqueredirect" },
  });
