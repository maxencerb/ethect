import { Effect, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { Socket } from "effect/socket";
import { Relay } from "@ethect/walletconnect/relay";

const Frame = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.optional(Schema.String), // none in an answer of the page
    params: Schema.optional(
      Schema.Struct({
        topic: Schema.optional(Schema.String),
        topics: Schema.optional(Schema.Array(Schema.String)),
        message: Schema.optional(Schema.String),
        tag: Schema.optional(Schema.Number),
        ttl: Schema.optional(Schema.Number),
      }),
    ),
  }),
);

/**
 * Until `@ethect/walletconnect` has a relay to run: `Relay.memory`, for a page. What
 * `Relay.webSocket` says is passed on to the relay of this process. It is no relay to deploy: it does
 * not know its clients, and keeps what they have read.
 */
export const relay = Effect.gen(function* () {
  const { publish, subscribe } = yield* Relay.Relay;
  const socket = yield* (yield* HttpServerRequest.HttpServerRequest).upgrade;
  const { write } = yield* socket.writer;
  const pull = yield* Socket.readerString(socket);
  const say = (text: string) => Effect.ignore(write(text));

  let count = 0;
  const follow = (topic: string) =>
    subscribe(topic, (data) =>
      say(
        JSON.stringify({
          id: ++count,
          jsonrpc: "2.0",
          method: "irn_subscription",
          params: { id: topic, data },
        }),
      ),
    );

  const hear = Effect.fnUntraced(function* (text: string) {
    const { method, params = {} } = yield* Schema.decodeEffect(Frame)(text);
    if (method === undefined) return;
    const { topic = "", topics = [topic], message = "", tag = 0, ttl = 0 } = params;
    if (method === "irn_publish") yield* publish({ topic, message, tag, ttl });
    else yield* Effect.forEach(topics, follow, { discard: true });
    const id = /"id":(\d+)/.exec(text)?.[1]; // as it is written: a number of JavaScript is too short
    const result = JSON.stringify(
      method === "irn_batchSubscribe" ? topics : method === "irn_subscribe" ? topic : true,
    );
    yield* say(`{"id":${id},"jsonrpc":"2.0","result":${result}}`);
  });

  yield* Effect.flatMap(pull, Effect.forEach(hear)).pipe(Effect.forever, Effect.ignore);
  return HttpServerResponse.empty();
}).pipe(Effect.scoped);
