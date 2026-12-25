import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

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
 * A `fetch` that answers every request with `answer`, run in the context of the test: on its clock,
 * and interrupted when the request is aborted. A failure of it is a network failure: no response
 * at all. No request leaves the process.
 */
export const make = (
  answer: (asked: Asked) => Effect.Effect<Response, unknown>,
): Layer.Layer<never> =>
  Layer.effect(FetchHttpClient.Fetch)(
    Effect.map(Effect.context<never>(), (context) => (input: RequestInfo | URL, init = {}) => {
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
  );
