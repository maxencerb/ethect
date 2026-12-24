import { Effect, Layer } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";

/** A request as a server sees it. */
export interface Asked {
  readonly method: string;
  /** The whole of it, with its query. */
  readonly url: string;
  /** The JSON it carries, when it carries one. */
  readonly body: unknown;
  readonly headers: Readonly<Record<string, string>>;
}

/** A scripted server, as the `HttpClient` the lookups ask gateways and metadata with. */
export interface FakeHttp {
  /** Every request received, in order. */
  readonly requests: ReadonlyArray<Asked>;
  readonly client: HttpClient.HttpClient;
  readonly layer: Layer.Layer<HttpClient.HttpClient>;
}

/** A response with a JSON body, which says it is JSON. */
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const decoder = new TextDecoder();

/**
 * An `HttpClient` that answers every request with `respond(request)`. A failure
 * of `respond` is a network failure: no response at all.
 */
export const make = (
  respond: (request: Asked) => Response | Effect.Effect<Response, unknown>,
): FakeHttp => {
  const requests: Array<Asked> = [];
  const client = HttpClient.make((request, url) => {
    const body =
      request.body._tag === "Uint8Array"
        ? JSON.parse(decoder.decode(request.body.body))
        : undefined;
    const asked = { method: request.method, url: url.href, body, headers: request.headers };
    requests.push(asked);
    const response = respond(asked);
    return (Effect.isEffect(response) ? response : Effect.succeed(response)).pipe(
      Effect.map((answered) => HttpClientResponse.fromWeb(request, answered)),
      Effect.mapError(
        (cause) =>
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, cause }),
          }),
      ),
    );
  });
  return { requests, client, layer: Layer.succeed(HttpClient.HttpClient)(client) };
};

/** A client that no test expects to be asked: a request to it fails the test. */
export const none: FakeHttp = make((request) =>
  Effect.die(`no server was expected to be asked: ${request.method} ${request.url}`),
);
