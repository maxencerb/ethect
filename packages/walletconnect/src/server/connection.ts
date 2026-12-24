/**
 * One client on its socket: JSON-RPC, one object in each frame. What it may ask, and what it is
 * answered, as Reown's relay does:
 *
 * | Method                                              | Does                                       |
 * | --------------------------------------------------- | ------------------------------------------ |
 * | `irn_publish`                                       | leaves a message in a topic                |
 * | `irn_subscribe`, `irn_batchSubscribe`               | follows topics. The id of each comes back  |
 * | `irn_unsubscribe`, `irn_batchUnsubscribe`           | leaves them. `true`, whatever the id       |
 * | `irn_fetchMessages`, `irn_batchFetchMessages`       | nothing: what waits comes to who follows   |
 * | `wc_proposeSession`                                 | `irn_subscribe`, and `irn_publish` of 1100 |
 * | `wc_approveSession`                                 | the same, for 1101 and 1102                |
 * | anything else, or a field that is missing           | an error under the id 0                    |
 *
 * A client that asks too fast is read more slowly, and nobody else waits for it. One that does not
 * read what it is sent is let go.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Clock, Deferred, Effect, Queue, type Scope } from "effect";
import * as Socket from "effect/socket/Socket";
import * as Read from "../protocol/read.ts";
import type { Exchange, Kept, Problem } from "./exchange.ts";
import type { Limits } from "./RelayServer.ts";

/** The longest frame that is read, in characters. */
const LONGEST = 1_000_000;
/** The most topics of one request. */
const BATCH = 500;
/** The shortest and the longest time a message may ask to be kept for, in seconds. */
const [SHORT, LONG] = [30, 30 * 24 * 60 * 60];
/** How often a quiet client hears something. The official SDK leaves after 35 seconds of silence. */
const BEAT = "30 seconds";
/** The characters of a frame that count for a request more: a long one takes longer to read. */
const EACH = 20_000;
/** How much may wait in the memory of a socket for a client to read it, in bytes. */
const UNREAD = 8_000_000;

/** The longest message, in characters: a request, or anything else. */
const [REQUEST, OTHER] = [399_000, 106_496];

const refuse = (code: number, message: string, data?: string): Problem => ({
  code,
  message,
  ...(data === undefined ? {} : { data }),
});

const UNREADABLE = refuse(-32600, "Failed to deserialize request", "Serialization");

const frame = (id: string, more: object) =>
  `{"id":${id},"jsonrpc":"2.0",${JSON.stringify(more).slice(1)}`;

/**
 * The id of a request as its digits. The official SDK sends 19 of them, in a text, and reads the
 * answer digit by digit: as a number of JavaScript, the last ones would be lost.
 */
const idOf = (id: unknown, text: string): string | undefined => {
  if (typeof id === "string") return /^\d+$/.test(id) ? id : undefined;
  if (typeof id !== "number" || id < 0 || !Number.isInteger(id)) return undefined;
  if (Number.isSafeInteger(id)) return String(id);
  for (const [, digits] of text.matchAll(/"id"\s*:\s*(\d+)/g)) {
    if (Number(digits) === id) return digits;
  }
  return undefined;
};

/** The topics a request names, by its method. */
const topicsOf = (method: unknown, params: { readonly [key: string]: unknown }): unknown => {
  switch (method) {
    case "irn_publish":
    case "irn_subscribe":
    case "irn_unsubscribe":
    case "irn_fetchMessages":
      return [params["topic"]];
    case "irn_batchSubscribe":
    case "irn_batchFetchMessages":
      return params["topics"];
    case "irn_batchUnsubscribe":
      return Read.items(params["subscriptions"]).map((one) => Read.fields(one)["topic"]);
    case "wc_proposeSession":
      return [params["pairingTopic"]];
    case "wc_approveSession":
      return [params["sessionTopic"], params["pairingTopic"]];
    default:
      return undefined;
  }
};

/** The same, in lowercase, or why they are none. */
const namesOf = (topics: unknown): ReadonlyArray<string> | Problem => {
  if (!Array.isArray(topics) || topics.some((name) => typeof name !== "string")) return UNREADABLE;
  if (topics.length === 0) return refuse(-32600, "The batch contains no items", "BatchEmpty");
  if (topics.length > BATCH) {
    return refuse(-32600, "The batch contains too many items", "BatchLimitExceeded");
  }
  return (topics as ReadonlyArray<string>).every((name) => /^[0-9a-f]{64}$/i.test(name))
    ? (topics as ReadonlyArray<string>).map((name) => name.toLowerCase())
    : refuse(-32600, "Topic decoding failed", "InvalidTopic");
};

/** The id of what a client follows: the same each time it asks for one topic. */
const followed = (client: string, topic: string) => bytesToHex(sha256(utf8ToBytes(topic + client)));

export const serve = ({
  behind,
  client,
  exchange,
  limits,
  socket,
}: {
  readonly socket: Socket.Socket;
  /** The id of the client. */
  readonly client: string;
  readonly exchange: Exchange;
  readonly limits: Limits & { readonly requestsPerSecond: number };
  /** How much waits in the memory of the socket, where the platform says it. */
  readonly behind: () => number;
}): Effect.Effect<void, Socket.SocketError, Scope.Scope> =>
  Effect.gen(function* () {
    const clock = yield* Clock.clockWith(Effect.succeed);
    const now = () => clock.currentTimeMillisUnsafe();
    const pull = yield* Socket.readerString(socket);
    const writer = yield* socket.writer;
    const frames = yield* Queue.unbounded<string>();
    const say = (text: string) => void Queue.offerUnsafe(frames, text);
    /** Done with why the relay ends the connection. */
    const ending = yield* Deferred.make<string>();

    const peer = yield* Effect.acquireRelease(
      Effect.sync(() =>
        exchange.join(client, (number, { at, attestation, message, tag, topic }: Kept) =>
          say(
            frame(String(number), {
              method: "irn_subscription",
              params: {
                id: followed(client, topic),
                data: {
                  topic,
                  message,
                  publishedAt: Math.floor(at / 1000),
                  ...(tag === 0 ? {} : { tag }),
                  ...(attestation === undefined ? {} : { attestation }),
                },
              },
            }),
          ),
        ),
      ),
      (peer) => Effect.sync(() => exchange.close(peer, now())),
    );

    // --- what it asks ---------------------------------------------------------------------------

    /** Leaves a message in a topic, or says why it does not. */
    const publish = (
      topic: string,
      { attestation, message, ttl: asked }: { readonly [key: string]: unknown },
      tag: number | undefined,
    ): Problem | undefined => {
      const ttl = Read.count(asked);
      if (typeof message !== "string" || ttl === undefined || tag === undefined) return UNREADABLE;
      const most = limits.message ?? (tag === 1108 ? REQUEST : OTHER);
      if (message.length > most) {
        const why = `Message: PayloadSizeLimitExceeded(${most})`;
        return refuse(-32600, why, "PayloadSizeExceeded");
      }
      if (ttl < SHORT) return refuse(-32000, "Message: TtlTooShort", "TtlTooShort");
      if (ttl > LONG) return refuse(-32000, "Message: TtlTooLong", "TtlTooLong");
      const proof = Read.text(attestation) === "" ? {} : { attestation: Read.text(attestation) };
      return exchange.publish(peer, { topic, message, tag, ...proof }, ttl, now());
    };

    /** What a request comes to: a result, or why there is none. */
    const answer = (
      method: string,
      params: { readonly [key: string]: unknown },
      names: ReadonlyArray<string>,
    ): unknown => {
      const done = { result: true };
      const [name, other] = names as [string, string];
      switch (method) {
        case "irn_publish":
          return publish(name, params, Read.count(params["tag"])) ?? done;
        case "irn_subscribe":
        case "irn_batchSubscribe": {
          const ids = names.map((name) => followed(client, name));
          const result = method === "irn_subscribe" ? ids[0] : ids;
          return exchange.follow(peer, names, now()) ?? { result };
        }
        case "irn_unsubscribe":
        case "irn_batchUnsubscribe":
          for (const name of names) exchange.leave(peer, name, now());
          return done;
        case "wc_proposeSession": {
          const proposal = { ...params, message: params["sessionProposal"] };
          return exchange.follow(peer, [name], now()) ?? publish(name, proposal, 1100) ?? done;
        }
        case "wc_approveSession": {
          const { sessionProposalResponse, sessionSettlementRequest, ttl } = params;
          return (
            exchange.follow(peer, [name], now()) ??
            publish(name, { ttl, message: sessionSettlementRequest }, 1102) ??
            publish(other, { ttl, message: sessionProposalResponse }, 1101) ??
            done
          );
        }
        default:
          // to fetch messages gives none: they come to who follows the topic
          return { result: { messages: [], hasMore: false } };
      }
    };

    /**
     * Reads a frame, and says what it counts for: one, and more for a list of topics. To say that a
     * message was read is free.
     */
    const hear = (text: string): number => {
      const parsed = Read.fields(text.length > LONGEST ? undefined : Read.json(text));
      const { id: given, method, result } = parsed;
      const id = idOf(given, text);
      if (id !== undefined && method === undefined) {
        return result !== undefined && exchange.read(peer, Number(id), now()) ? 0 : 1;
      }
      const params = Read.fields(parsed["params"]);
      const names = namesOf(topicsOf(method, params));
      const outcome =
        id === undefined
          ? UNREADABLE
          : id.length < 16
            ? refuse(-32600, "Invalid request ID", "InvalidRequestId")
            : "code" in names
              ? names
              : answer(String(method), params, names);
      // what cannot be read is of no request: the id is lost
      if (outcome === UNREADABLE) say(frame("0", { error: UNREADABLE }));
      else
        say(frame(id!, "code" in (outcome as object) ? { error: outcome } : (outcome as object)));
      return "code" in names ? 1 : 1 + names.length / 10;
    };

    // --- the connection -------------------------------------------------------------------------

    yield* Queue.takeAll(frames).pipe(
      Effect.flatMap((texts) => writer.writeAll(texts)),
      Effect.forever,
      Effect.ignore,
      Effect.forkScoped,
    );

    yield* Effect.gen(function* () {
      while (true) {
        yield* Effect.sleep(BEAT);
        // no client knows this method, and all of them pass over it: Effect's sockets send no ping
        say(frame(String(now() * 100), { method: "irn_ping", params: {} }));
      }
    }).pipe(Effect.forkScoped);

    const reading = Effect.gen(function* () {
      let left = limits.requestsPerSecond;
      let at = now();
      while (true) {
        for (const text of yield* pull) {
          left -= hear(text) + text.length / EACH;
          if (behind() > UNREAD) yield* Deferred.succeed(ending, "This client does not read");
          left = Math.min(
            limits.requestsPerSecond,
            left + ((now() - at) / 1000) * limits.requestsPerSecond,
          );
          at = now();
          // Not read meanwhile, the socket itself makes the client wait.
          if (left < 0) yield* Effect.sleep((-left / limits.requestsPerSecond) * 1000);
        }
      }
    });
    yield* Effect.raceFirst(
      Effect.ignore(reading),
      Effect.flatMap(Deferred.await(ending), (why) =>
        Effect.ignore(writer.write(new Socket.CloseEvent(1008, why))),
      ),
    );
  });
