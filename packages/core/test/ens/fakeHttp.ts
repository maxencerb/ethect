import { Effect, type Layer } from "effect";
import type { HttpClient } from "effect/http";
import * as MockFetch from "../harness/mockFetch.ts";

/** A request as a server sees it. */
export interface Asked {
  readonly method: string;
  /** The whole of it, with its query. */
  readonly url: string;
  /** The JSON it carries, when it carries one. */
  readonly body: unknown;
  readonly headers: Readonly<Record<string, string>>;
}

/** A scripted server, as the client the lookups ask gateways and metadata with. */
export interface FakeHttp {
  /** Every request received, in order. */
  readonly requests: ReadonlyArray<Asked>;
  readonly layer: Layer.Layer<HttpClient.HttpClient>;
}

/** A response with a JSON body, which says it is JSON. */
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * A server that answers every request with `respond(request)`. A failure
 * of `respond` is a network failure: no response at all.
 */
export const make = (
  respond: (request: Asked) => Response | Effect.Effect<Response, unknown>,
): FakeHttp => {
  const requests: Array<Asked> = [];
  const layer = MockFetch.make(({ body, headers, init, url }) => {
    const asked = {
      method: init.method ?? "GET",
      url: new URL(url).href,
      body: body === "" ? undefined : JSON.parse(body),
      headers,
    };
    requests.push(asked);
    const response = respond(asked);
    return Effect.isEffect(response) ? response : Effect.succeed(response);
  });
  return { requests, layer };
};

/** A server that no test expects to be asked: a request to it fails the test. */
export const none: FakeHttp = make((request) =>
  Effect.die(`no server was expected to be asked: ${request.method} ${request.url}`),
);
