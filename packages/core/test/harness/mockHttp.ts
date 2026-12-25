import type { Effect, Layer } from "effect";
import type { HttpClient } from "effect/http";
import * as MockFetch from "./mockFetch.ts";

/** A JSON-RPC answer to `request`, as a node would send it. */
export const result = (request: { readonly id: unknown }, value: unknown) => ({
  jsonrpc: "2.0",
  id: request.id,
  result: value,
});

/** A JSON-RPC error answer to `request`. */
export const error = (
  request: { readonly id: unknown },
  code: number,
  message: string,
  data?: unknown,
) => ({ jsonrpc: "2.0", id: request.id, error: { code, message, data } });

/** An HTTP response with a JSON body. */
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A scripted HTTP server, as the client a transport asks with. */
export interface MockHttp {
  /** The JSON bodies received, in order. */
  readonly bodies: ReadonlyArray<any>;
  readonly layer: Layer.Layer<HttpClient.HttpClient>;
}

/**
 * A server that answers every request with `respond(body)`. A failure of `respond` is a network
 * failure: no response at all.
 */
export const make = (respond: (body: any) => Effect.Effect<Response, unknown>): MockHttp => {
  const bodies: Array<any> = [];
  return {
    bodies,
    layer: MockFetch.make((asked) => {
      const body = JSON.parse(asked.body);
      bodies.push(body);
      return respond(body);
    }),
  };
};
