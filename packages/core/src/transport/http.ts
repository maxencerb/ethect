import { Effect, Exit, flow, Layer, Redacted, Request, RequestResolver } from "effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { TransportError } from "../errors/TransportError.ts";
import * as JsonRpc from "./jsonRpc.ts";
import { type Connector, fromLayer, named as namedTransport } from "./connector.ts";
import { type Error, Transport } from "./service.ts";
import type { HttpOptions as Options } from "./Transport.ts";
import { hostOf, named, reveal, sealing, type Url } from "./url.ts";

// Declared in the file of its module, `Transport`.
export type { HttpOptions as Options } from "./Transport.ts";

interface Call extends Request.Request<unknown, Error> {
  readonly method: string;
  readonly params: JsonRpc.Params;
}
const Call = Request.of<Call>();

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
      // The client names a span by the URL it asks: for a secret one it records none.
      const execute = Redacted.isRedacted(url)
        ? flow(
            client.execute,
            Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
          )
        : client.execute;
      let nextId = 0;

      // POSTs a body and returns what came back as JSON, with the failure of
      // whatever in it is not a JSON-RPC answer: the HTTP status when it is an
      // error status, the body itself otherwise. That failure is made when there
      // is one, not for every answer.
      const exchange = Effect.fnUntraced(function* (body: string) {
        const [status, text] = yield* HttpClientRequest.post(reveal(url)).pipe(
          HttpClientRequest.bodyText(body, "application/json"),
          execute,
          Effect.flatMap((response) =>
            Effect.all([Effect.succeed(response.status), response.text]),
          ),
          Effect.mapError(
            (cause) =>
              new TransportError({
                reason: { _tag: "Unreachable" },
                message: `The HTTP request to ${named(url)} failed`,
                cause,
              }),
          ),
        );
        const unanswered = (): TransportError =>
          status >= 200 && status < 300
            ? JsonRpc.malformed(text)
            : new TransportError({
                reason: { _tag: "HttpStatus", status, body: text },
                message: `${named(url)} answered with HTTP status ${status}`,
              });
        const json = yield* Effect.mapError(JsonRpc.parse(text), unanswered);
        return { json, unanswered };
      });

      const single: Transport["Service"]["request"] = (method, params) =>
        JsonRpc.stringify(JsonRpc.request(nextId++, method, params)).pipe(
          Effect.flatMap(exchange),
          Effect.flatMap(({ json, unanswered }) => {
            const message = JsonRpc.read(json);
            return message._tag === "Answer" ? message.outcome : Effect.fail(unanswered());
          }),
        );
      // Every failure leaves through here: for a secret URL, without it.
      const sealed = (request: Transport["Service"]["request"]) =>
        Transport.of({
          request: (method, params) => Effect.mapError(request(method, params), seal),
        });
      if (options.batch === undefined) return sealed(single);

      // The outcome of each call of a batch, by its id as text.
      const outcomes = ({ json, unanswered }: Effect.Success<ReturnType<typeof exchange>>) => {
        if (!Array.isArray(json)) {
          // An error in place of the batch is the answer to every call in it.
          const message = JsonRpc.read(json);
          const refusal: JsonRpc.Outcome =
            message._tag === "Answer" && Exit.isFailure(message.outcome)
              ? message.outcome
              : Exit.fail(unanswered());
          return () => refusal;
        }
        // Answers come back in any order, and a node may leave some out. One
        // that is not JSON-RPC only fails the call it names.
        const byId = new Map<string, JsonRpc.Outcome>();
        for (const element of json) {
          const message = JsonRpc.read(element);
          if (message._tag === "Answer") byId.set(String(message.id), message.outcome);
          if (message._tag === "Unreadable") {
            byId.set(String(message.id), Exit.fail(JsonRpc.malformed(element)));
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
            const text = yield* Effect.exit(JsonRpc.stringify(JsonRpc.request(id, method, params)));
            if (Exit.isFailure(text)) entry.completeUnsafe(text);
            else {
              calls.set(String(id), entry);
              texts.push(text.value);
            }
          }
          if (calls.size === 0) return;
          const answer = yield* Effect.exit(Effect.map(exchange(`[${texts.join(",")}]`), outcomes));
          for (const [id, entry] of calls) {
            entry.completeUnsafe(Exit.isFailure(answer) ? answer : answer.value(id));
          }
        }),
      });
      return sealed((method, params) => Effect.request(Call({ method, params }), resolver));
    }),
  );

/**
 * A transport that POSTs each call to `url`, for the chain it is piped into:
 * `base.pipe(Transport.http(url))`.
 *
 * It uses the `HttpClient` in context, so the runtime's client (fetch, undici)
 * and everything set on it (headers, retries, a proxy) apply.
 *
 * A `url` given as a `Redacted` is a secret: no failure holds it, and the
 * client records no span for its requests, since a span is named by its URL.
 */
export const http = (url: Url | URL, options: Options = {}): Connector<HttpClient.HttpClient> =>
  fromLayer(namedTransport(layer(url, options), hostOf(url)));
