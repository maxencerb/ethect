import { Effect } from "effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { leadsTo } from "../internal/fetch.ts";
import { type Connector, located } from "./connector.ts";
import { batched } from "./batched.ts";
import { over, type Post, type Posting, publicInstead, schemes } from "./http.ts";
import type { HttpOptions as Options } from "./Transport.ts";
import type { Url } from "./url.ts";

const requestOf = (url: string | URL, { body, headers }: Posting) =>
  HttpClientRequest.post(url).pipe(
    HttpClientRequest.setHeaders(headers),
    HttpClientRequest.bodyText(body, headers["content-type"]),
  );

/** Posts with the client of the program. Its own span is off: it would hold the URL. */
const posting: Effect.Effect<Post, never, HttpClient.HttpClient> = Effect.map(
  HttpClient.HttpClient,
  (client) => ({
    send: (url, posting) =>
      client.execute(requestOf(url, posting)).pipe(
        Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
        Effect.flatMap(({ headers, status, text }) => {
          const elsewhere = leadsTo(status, headers["location"], url);
          return Effect.map(text, (text) => ({
            status,
            retryAfter: headers["retry-after"],
            elsewhere,
            text: elsewhere === undefined ? text : "",
          }));
        }),
      ),
    isUntraced: (fiber, url) =>
      fiber.getRef(HttpClient.TracerDisabledWhen)(requestOf(url, { body: "", headers: {} })),
  }),
);

const connector = located({
  verb: "Transport.httpClient",
  schemes,
  instead: publicInstead("Transport.httpClient"),
});

/**
 * Transport: POSTs each call to `url` with the `HttpClient` in context, for the chain it is piped
 * into: `base.pipe(Transport.httpClient(url))`. It is {@link http} with Effect's client in place of
 * `fetch`, for a program that has set one up: a proxy, retries, a limit of its own.
 *
 * What the client does applies to each request, and a retry of it comes before those of
 * `Transport.Retries`. The span of the client is off, since it holds the URL: the request has the
 * span `POST` of this transport.
 */
export const httpClient = (
  url: Url | URL,
  options: Options = {},
): Connector<HttpClient.HttpClient> =>
  connector(url, over(url, options, posting, batched), options.timeout);
