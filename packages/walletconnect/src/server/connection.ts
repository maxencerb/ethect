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
 * read what it is sent is let go, and so is one that never says that it did, when room is needed.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Clock, Deferred, Effect, Exit, Option, Queue, Schema, type Scope } from "effect";
import * as Socket from "effect/socket/Socket";
import * as Read from "../protocol/read.ts";
import { BATCH, FRAME, LONGEST, LONGEST_OTHER } from "../relay/bounds.ts";
import type { Exchange, Kept, Problem } from "./exchange.ts";
import type { Wire } from "./wire.ts";

/** The longest frame that is waited for, in bytes. */
const FRAME_BYTES = 4_000_000;
/** The shortest and the longest time a message may ask to be kept for, in seconds. */
const [SHORT, LONG] = [30, 30 * 24 * 60 * 60];
/**
 * How often a quiet client hears something. The official SDK leaves after 35 seconds of silence.
 */
const BEAT = "30 seconds";
/** The characters of a frame that count for a request more: a long one takes longer to read. */
const WEIGHT = 20_000;
/**
 * How much may wait for a client to read it, in bytes: in the memory of its socket, and before it,
 * since a write waits for a socket that is full.
 */
const UNREAD = 8_000_000;
/** How much may wait on all the sockets together, and what each one may have when there is more. */
const [ALL, SHARE] = [200_000_000, 50_000];

/** What waits on the sockets of a relay, in bytes: to be read by a client, or for the end of a frame. */
export interface Waiting {
  total: number;
}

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
  // zeros before it would make an answer that is no JSON
  if (typeof id === "string") return /^(?:0|[1-9]\d*)$/.test(id) ? id : undefined;
  if (typeof id !== "number" || id < 0 || !Number.isInteger(id)) return undefined;
  if (Number.isSafeInteger(id)) return String(id);
  for (const [, digits] of text.matchAll(/"id"\s*:\s*(\d+)/g)) {
    if (Number(digits) === id) return digits;
  }
  return undefined;
};

/** What a method is asked with. A field more is passed over. */
const One = Schema.Struct({ topic: Schema.String });
const Many = Schema.Struct({ topics: Schema.Array(Schema.String) });
const Left = Schema.Struct({ subscriptions: Schema.Array(One) });
const Published = Schema.Struct({
  topic: Schema.String,
  message: Schema.String,
  /** In seconds. */
  ttl: Schema.Int,
  tag: Schema.Int,
  attestation: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const { attestation, ttl } = Published.fields;
const Proposed = Schema.Struct({
  ttl,
  attestation,
  pairingTopic: Schema.String,
  sessionProposal: Schema.String,
});
const Approved = Schema.Struct({
  ttl,
  pairingTopic: Schema.String,
  sessionTopic: Schema.String,
  sessionProposalResponse: Schema.String,
  sessionSettlementRequest: Schema.String,
});

/** A request that is read: the topics it names, and what it does with them once they are looked at. */
interface Asked {
  readonly topics: ReadonlyArray<string>;
  /** Its result, or why there is none. It is given as many names as there are topics. */
  readonly run: (names: ReadonlyArray<string>) => object;
}

/** A method: what it is asked with, the topics it names, and what it does. */
const method = <A>(
  params: Schema.Decoder<A>,
  topics: (params: A) => ReadonlyArray<string>,
  run: (names: readonly [string, string], params: A) => object,
): ((params: unknown) => Option.Option<Asked>) => {
  const read = Schema.decodeUnknownOption(params);
  return (given) =>
    Option.map(read(given), (known) => ({
      topics: topics(known),
      run: (names) => run(names as readonly [string, string], known),
    }));
};

/** The topics of a request, in lowercase, or why they are none. */
const namesOf = (topics: ReadonlyArray<string>): ReadonlyArray<string> | Problem => {
  if (topics.length === 0) return refuse(-32600, "The batch contains no items", "BatchEmpty");
  if (topics.length > BATCH) {
    return refuse(-32600, "The batch contains too many items", "BatchLimitExceeded");
  }
  return topics.every((name) => /^[0-9a-f]{64}$/i.test(name))
    ? topics.map((name) => name.toLowerCase())
    : refuse(-32600, "Topic decoding failed", "InvalidTopic");
};

/** The id of what a client follows: the same each time it asks for one topic. */
const followed = (client: string, topic: string) => bytesToHex(sha256(utf8ToBytes(topic + client)));

export const serve = ({
  client,
  exchange,
  limits,
  socket,
  waiting,
  wire,
}: {
  readonly socket: Socket.Socket;
  /** The id of the client. */
  readonly client: string;
  readonly exchange: Exchange;
  readonly limits: { readonly message: number | undefined; readonly requestsPerSecond: number };
  /** What waits on all the sockets, this one included. */
  readonly waiting: Waiting;
  readonly wire: Wire;
}): Effect.Effect<void, Socket.SocketError, Scope.Scope> =>
  Effect.gen(function* () {
    const clock = yield* Clock.clockWith(Effect.succeed);
    const now = () => clock.currentTimeMillisUnsafe();
    const pull = yield* Socket.readerString(socket);
    const writer = yield* socket.writer;
    const frames = yield* Queue.unbounded<string>();
    /** The characters of the frames no write has taken yet. A message may have more bytes. */
    let unsent = 0;
    const say = (text: string) => {
      if (Queue.offerUnsafe(frames, text)) unsent += text.length;
    };
    /** Done with why the relay ends the connection. */
    const ending = yield* Deferred.make<Socket.CloseEvent>();
    const end = (code: number, why: string) =>
      void Deferred.doneUnsafe(ending, Exit.succeed(new Socket.CloseEvent(code, why)));
    /** The bytes that came since the last frame, and what this socket counts for. */
    let coming = 0;
    let own = 0;
    const count = (now: number) => {
      waiting.total += now - own;
      own = now;
    };
    const weigh = () => {
      count(unsent + wire.behind() + coming);
      if (coming > FRAME_BYTES) end(1009, `A frame has ${FRAME_BYTES} bytes at most`);
      else if (own > UNREAD) end(1008, "This client does not read");
      else if (own > SHARE && waiting.total > ALL) end(1013, "Too much waits on this relay");
    };
    yield* Effect.addFinalizer(() => Effect.sync(() => count(0)));
    yield* wire.coming((bytes) => {
      coming += bytes;
      weigh();
    });

    const peer = yield* Effect.acquireRelease(
      Effect.sync(() =>
        exchange.join(
          client,
          (number, { at, attestation, message, tag, topic }: Kept) =>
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
          () => end(1008, "This client does not say what it read"),
        ),
      ),
      (peer) => Effect.sync(() => exchange.close(peer, now())),
    );

    // --- what it asks ---------------------------------------------------------------------------

    /** Leaves a message in a topic, or says why it does not. */
    const publish = (
      topic: string,
      { attestation, message, tag, ttl }: Omit<typeof Published.Type, "topic">,
    ): Problem | undefined => {
      const most = limits.message ?? (tag === 1108 ? LONGEST : LONGEST_OTHER);
      if (message.length > most) {
        const why = `Message: PayloadSizeLimitExceeded(${most})`;
        return refuse(-32600, why, "PayloadSizeExceeded");
      }
      if (ttl < SHORT) return refuse(-32000, "Message: TtlTooShort", "TtlTooShort");
      if (ttl > LONG) return refuse(-32000, "Message: TtlTooLong", "TtlTooLong");
      const proof = attestation ? { attestation } : {};
      return exchange.publish(peer, { topic, message, tag, ...proof }, ttl, now());
    };

    const done = { result: true };
    const follow = (names: ReadonlyArray<string>) => exchange.follow(peer, names, now());
    const leave = (names: ReadonlyArray<string>) => {
      exchange.leave(peer, names, now());
      return done;
    };
    // what waits comes to who follows a topic, so there is nothing to fetch
    const nothing = () => ({ result: { messages: [], hasMore: false } });
    const one = ({ topic }: typeof One.Type) => [topic];
    const many = ({ topics }: typeof Many.Type) => topics;

    const methods = new Map<unknown, (params: unknown) => Option.Option<Asked>>(
      Object.entries({
        irn_publish: method(Published, one, ([name], params) => publish(name, params) ?? done),
        irn_subscribe: method(
          One,
          one,
          ([name]) => follow([name]) ?? { result: followed(client, name) },
        ),
        irn_batchSubscribe: method(
          Many,
          many,
          (names) => follow(names) ?? { result: names.map((name) => followed(client, name)) },
        ),
        irn_unsubscribe: method(One, one, ([name]) => leave([name])),
        irn_batchUnsubscribe: method(
          Left,
          ({ subscriptions }) => subscriptions.map(({ topic }) => topic),
          leave,
        ),
        irn_fetchMessages: method(One, one, nothing),
        irn_batchFetchMessages: method(Many, many, nothing),
        wc_proposeSession: method(
          Proposed,
          ({ pairingTopic }) => [pairingTopic],
          ([name], { sessionProposal: message, ...params }) =>
            follow([name]) ?? publish(name, { ...params, message, tag: 1100 }) ?? done,
        ),
        wc_approveSession: method(
          Approved,
          ({ pairingTopic, sessionTopic }) => [sessionTopic, pairingTopic],
          ([session, pairing], { sessionProposalResponse, sessionSettlementRequest, ttl }) =>
            follow([session]) ??
            publish(session, { ttl, message: sessionSettlementRequest, tag: 1102 }) ??
            publish(pairing, { ttl, message: sessionProposalResponse, tag: 1101 }) ??
            done,
        ),
      }),
    );

    /** What a request comes to, and how many topics it names. */
    const answer = (id: string, method: unknown, params: unknown): readonly [object, number] => {
      if (id.length < 16) return [refuse(-32600, "Invalid request ID", "InvalidRequestId"), 0];
      const asked = Option.getOrUndefined(methods.get(method)?.(params) ?? Option.none());
      if (asked === undefined) return [UNREADABLE, 0];
      const names = namesOf(asked.topics);
      return "code" in names ? [names, 0] : [asked.run(names), names.length];
    };

    /**
     * Reads a frame, and says what it counts for: one, and more for a list of topics. To say that a
     * message was read is free.
     */
    const hear = (text: string): number => {
      const parsed = Read.fields(text.length > FRAME ? undefined : Read.json(text));
      const { id: given, method, result } = parsed;
      const id = idOf(given, text);
      if (id !== undefined && method === undefined) {
        return result !== undefined && exchange.read(peer, Number(id), now()) ? 0 : 1;
      }
      const [outcome, count] =
        id === undefined ? [UNREADABLE, 0] : answer(id, method, parsed["params"]);
      // what cannot be read is of no request: the id is lost
      const under = id === undefined || outcome === UNREADABLE ? "0" : id;
      say(frame(under, "code" in outcome ? { error: outcome } : outcome));
      return 1 + count / 10;
    };

    // --- the connection -------------------------------------------------------------------------

    yield* Queue.takeAll(frames).pipe(
      Effect.flatMap((texts) => {
        for (const text of texts) unsent -= text.length;
        return writer.writeAll(texts);
      }),
      Effect.forever,
      Effect.ignore,
      Effect.forkScoped,
    );

    yield* Effect.gen(function* () {
      while (true) {
        yield* Effect.sleep(BEAT);
        // no client knows this method, and all of them pass over it: Effect's sockets send no ping
        say(frame(String(now() * 100), { method: "irn_ping", params: {} }));
        weigh();
      }
    }).pipe(Effect.forkScoped);

    const reading = Effect.gen(function* () {
      let left = limits.requestsPerSecond;
      let at = now();
      while (true) {
        const texts = yield* pull;
        coming = 0;
        for (const text of texts) {
          left -= hear(text) + text.length / WEIGHT;
          weigh();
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
    const why = yield* Effect.raceFirst(Effect.ignore(reading), Deferred.await(ending));
    if (why === undefined) return;
    yield* Effect.ignore(writer.write(why));
    yield* wire.hangUp;
  });
