/** The relay on a port, and clients that speak to it as the official SDK does, or as they should not. */
import { assert, describe, it } from "@effect/vitest";
import { ed25519 } from "@noble/curves/ed25519.js";
import {
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Queue,
  References,
  Scope,
  Tracer,
} from "effect";
import { TestClock } from "effect/testing";
import * as UrlParams from "effect/http/UrlParams";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Socket from "effect/socket/Socket";
import * as Signer from "@ethect/core/Signer";
import * as Base58 from "../../src/relay/base58.ts";
import { Relay } from "../../src/relay.ts";
import type { RelayServer } from "../../src/server.ts";
import { start, store } from "../harness/app.ts";
import {
  idOf,
  open,
  type Raw,
  request,
  seed,
  serve,
  tokenFor,
  topic,
} from "../harness/ownRelay.ts";
import * as TestWallet from "../harness/wallet.ts";

const minute = 60;
const post = (topic: string, message: string, more: object = {}) => ({
  topic,
  message,
  ttl: 5 * minute,
  tag: 1108,
  ...more,
});

/** Sends a text, and gives the next frame that comes. */
const said = ({ heard, send }: Raw, text: string) =>
  Effect.andThen(
    Effect.sync(() => send(text)),
    Queue.take(heard),
  );

describe("a relay on a port", () => {
  it.live("passes a message on, with what its sender says of it", () =>
    Effect.gen(function* () {
      const url = yield* serve();
      const [app, wallet] = [yield* open(url), yield* open(url)];
      const room = topic();
      const id = (yield* wallet.ask("irn_subscribe", { topic: room })).result;
      assert.match(id, /^[0-9a-f]{64}$/);
      // the same id each time: the SDK takes a new one for a new subscription
      assert.strictEqual((yield* wallet.ask("irn_subscribe", { topic: room })).result, id);
      const sent = yield* app.ask("irn_publish", post(room, "hello", { attestation: "signed" }));
      assert.strictEqual(sent.result, true);
      const { method, params } = JSON.parse(yield* Queue.take(wallet.heard));
      assert.strictEqual(method, "irn_subscription");
      const { publishedAt, ...data } = params.data;
      assert.deepStrictEqual(
        { ...params, data },
        { id, data: { topic: room, message: "hello", tag: 1108, attestation: "signed" } },
      );
      assert.closeTo(publishedAt, Date.now() / 1000, 5);
      assert.strictEqual(yield* Queue.size(app.heard), 0);
      // a tag of 0 is left out, and the ids of the relay have 15 digits
      yield* app.ask("irn_publish", post(room, "no tag", { tag: 0 }));
      const frame = yield* Queue.take(wallet.heard);
      assert.notProperty(JSON.parse(frame).params.data, "tag");
      assert.match(idOf(frame), /^\d{15}$/);
      yield* wallet.ask("irn_unsubscribe", { topic: room, id });
      yield* app.ask("irn_publish", post(room, "to nobody"));
      yield* wallet.ask("irn_fetchMessages", { topic: room });
      assert.strictEqual(yield* Queue.size(wallet.heard), 0);
    }),
  );

  it.live("goes on with the socket a client has left", () =>
    Effect.gen(function* () {
      const url = yield* serve();
      const [room, of] = [topic(), seed()];
      const app = yield* open(url);
      const first = yield* open(url, { of });
      yield* first.ask("irn_subscribe", { topic: room });
      const second = yield* open(url, { of, reads: false });
      yield* second.ask("irn_subscribe", { topic: room });
      yield* app.ask("irn_publish", post(room, "hello"));
      assert.strictEqual(yield* second.message, "hello");
      second.close();
      assert.strictEqual(yield* first.message, "hello");
    }),
  );

  it.live("keeps a message for a side that is away, and gives it again until it is read", () =>
    Effect.gen(function* () {
      const url = yield* serve();
      const app = yield* open(url);
      const [room, of] = [topic(), seed()];
      yield* app.ask("irn_publish", post(room, "while you were away"));
      const asleep = yield* open(url, { of, reads: false });
      yield* asleep.ask("irn_subscribe", { topic: room });
      assert.strictEqual(yield* asleep.message, "while you were away");
      asleep.close();
      const awake = yield* open(url, { of });
      yield* awake.ask("irn_subscribe", { topic: room });
      assert.strictEqual(yield* awake.message, "while you were away");
      // it answered that it read it: a third visit has nothing
      yield* awake.ask("irn_fetchMessages", { topic: room });
      const later = yield* open(url, { of });
      yield* later.ask("irn_subscribe", { topic: room });
      yield* later.ask("irn_fetchMessages", { topic: room });
      assert.strictEqual(yield* Queue.size(later.heard), 0);
    }),
  );

  it.live("is of two clients: a third one is told that all is well, and hears nothing", () =>
    Effect.gen(function* () {
      const url = yield* serve();
      const [app, wallet, other] = [yield* open(url), yield* open(url), yield* open(url)];
      const room = topic();
      yield* app.ask("irn_subscribe", { topic: room });
      yield* wallet.ask("irn_subscribe", { topic: room });
      assert.isString((yield* other.ask("irn_subscribe", { topic: room })).result);
      yield* app.ask("irn_publish", post(room, "for the wallet"));
      assert.strictEqual(yield* wallet.message, "for the wallet");
      yield* other.ask("irn_fetchMessages", { topic: room });
      assert.strictEqual(yield* Queue.size(other.heard), 0);
      const { error } = yield* other.ask("irn_publish", post(room, "me too"));
      assert.include(error.message, "NotParticipant");
    }),
  );

  it.live("answers each method as Reown's relay does", () =>
    Effect.gen(function* () {
      const client = yield* open(yield* serve());
      const [one, two] = [topic(), topic()];
      const both = { topics: [one, two] };
      const nothing = { messages: [], hasMore: false };
      const ids: ReadonlyArray<string> = (yield* client.ask("irn_batchSubscribe", both)).result;
      assert.lengthOf(new Set(ids), 2);
      for (const [method, params, result] of [
        ["irn_subscribe", { topic: one }, ids[0]],
        ["irn_subscribe", { topic: one.toUpperCase() }, ids[0]],
        ["irn_fetchMessages", { topic: one }, nothing],
        ["irn_batchFetchMessages", both, nothing],
        ["irn_unsubscribe", { topic: one, id: "whatever" }, true],
        ["irn_batchUnsubscribe", { subscriptions: [{ topic: two, id: ids[1] }] }, true],
        ["wc_proposeSession", { pairingTopic: one, sessionProposal: "a", ttl: 300 }, true],
        [
          "wc_approveSession",
          {
            pairingTopic: one,
            sessionTopic: two,
            sessionProposalResponse: "b",
            sessionSettlementRequest: "c",
            ttl: 300,
          },
          true,
        ],
      ] as const) {
        assert.deepStrictEqual((yield* client.ask(method, params)).result, result, method);
      }
    }),
  );

  it.live("gives a session that is proposed and approved in one request each", () =>
    Effect.gen(function* () {
      const url = yield* serve();
      const [app, wallet] = [yield* open(url), yield* open(url)];
      const [pairing, session] = [topic(), topic()];
      yield* app.ask("wc_proposeSession", {
        pairingTopic: pairing,
        sessionProposal: "propose",
        ttl: 300,
      });
      yield* wallet.ask("irn_subscribe", { topic: pairing });
      const tagOf = (frame: string) => {
        const { message, tag } = JSON.parse(frame).params.data;
        return [message, tag];
      };
      assert.deepStrictEqual(tagOf(yield* Queue.take(wallet.heard)), ["propose", 1100]);
      yield* wallet.ask("wc_approveSession", {
        pairingTopic: pairing,
        sessionTopic: session,
        sessionProposalResponse: "yes",
        sessionSettlementRequest: "settle",
        ttl: 300,
      });
      assert.deepStrictEqual(tagOf(yield* Queue.take(app.heard)), ["yes", 1101]);
      yield* app.ask("irn_subscribe", { topic: session });
      assert.deepStrictEqual(tagOf(yield* Queue.take(app.heard)), ["settle", 1102]);
      yield* app.ask("irn_publish", post(session, "sign"));
      assert.deepStrictEqual(tagOf(yield* Queue.take(wallet.heard)), ["sign", 1108]);
    }),
  );

  it.live("answers under the id it was asked with, to the last digit", () =>
    Effect.gen(function* () {
      const client = yield* open(yield* serve());
      const params = { topic: topic() };
      for (const id of ["1766530000000123457", "1766530000000123", "9007199254740993"]) {
        assert.strictEqual(idOf(yield* said(client, request("irn_subscribe", params, id))), id);
        const quoted = yield* said(client, request("irn_subscribe", params, `"${id}"`));
        assert.strictEqual(idOf(quoted), id);
      }
      // the number of the frame, and not one that a field of it has
      const inner = `{"jsonrpc":"2.0","method":"irn_subscribe","params":{"id":1766530000000123111,"topic":"${topic()}"},"id":1766530000000999999}`;
      assert.strictEqual(idOf(yield* said(client, inner)), "1766530000000999999");
    }),
  );

  it.live("refuses what is no request with the codes of Reown's relay, and stays open", () =>
    Effect.gen(function* () {
      const client = yield* open(yield* serve());
      const room = topic();
      for (const text of [
        "",
        "no JSON",
        "[]",
        "null",
        "[".repeat(100_000),
        request("irn_nothing", {}),
        request("irn_subscribe", {}),
        request("irn_subscribe", { topic: 5 }),
        request("irn_publish", { topic: room, message: "a", ttl: 300 }),
        request("irn_publish", { topic: room, message: "a", tag: 1 }),
        request("irn_subscribe", { topic: room }, '"1766530000000123,"'),
        request("irn_publish", { topic: room, message: 5, ttl: 300, tag: 1 }),
        request("irn_batchSubscribe", { topics: "all" }),
        request("irn_subscribe", { topic: room }, "-1766530000000123"),
        request("irn_subscribe", { topic: room }, "17665300000.5"),
      ]) {
        const { error, id } = JSON.parse(yield* said(client, text));
        assert.deepStrictEqual([id, error.code, error.data], [0, -32600, "Serialization"], text);
      }
      for (const [text, code, data] of [
        [request("irn_subscribe", { topic: room }, "12"), -32600, "InvalidRequestId"],
        [request("irn_subscribe", { topic: "abc" }), -32600, "InvalidTopic"],
        [request("irn_batchSubscribe", { topics: [] }), -32600, "BatchEmpty"],
        [
          request("irn_batchSubscribe", { topics: Array(501).fill(room) }),
          -32600,
          "BatchLimitExceeded",
        ],
        [request("irn_publish", post(room, "a", { ttl: 29 })), -32000, "TtlTooShort"],
        [request("irn_publish", post(room, "a", { ttl: 2_592_001 })), -32000, "TtlTooLong"],
        [request("irn_publish", post(room, "a".repeat(399_001))), -32600, "PayloadSizeExceeded"],
        [
          request("irn_publish", post(room, "a".repeat(106_497), { tag: 1109 })),
          -32600,
          "PayloadSizeExceeded",
        ],
      ] as const) {
        const { error } = JSON.parse(yield* said(client, text));
        assert.deepStrictEqual([error.code, error.data], [code, data]);
      }
      for (const [length, tag] of [
        [399_000, 1108],
        [106_496, 1109],
      ] as const) {
        const { result } = yield* client.ask(
          "irn_publish",
          post(room, "a".repeat(length), { tag }),
        );
        assert.strictEqual(result, true);
      }
    }),
  );
});

describe("who may connect to a relay", () => {
  /** What a client reads that asks over HTTP. */
  const asked = (url: string, auth?: string) =>
    Effect.promise(async () => {
      const query = auth === undefined ? "" : `?${new URLSearchParams({ auth }).toString()}`;
      const headers = { origin: "https://example.com" };
      const response = await fetch(`${url.replace("ws:", "http:")}/${query}`, { headers });
      return [response.status, await response.text()] as const;
    });

  it.live("is any client that proves who it is, to this relay, now", () =>
    Effect.gen(function* () {
      const url = yield* serve();
      const good = tokenFor(url);
      const [header, claims, signature] = good.split(".") as [string, string, string];
      const other = tokenFor(url).split(".")[2]!;
      for (const [auth, why] of [
        [undefined, "JWT is missing"],
        ["", "JWT is missing"],
        ["a.b.c", "Invalid format"],
        ["a".repeat(10_000), "Invalid format"],
        [`${good}.more`, "Invalid format"],
        [`${header}.${claims}.${other}`, "Invalid signature"],
        [`${header}.${claims}.`, "Invalid signature"],
        [`${header}A.${claims}.${signature}`, "Invalid signature"],
        [tokenFor("wss://relay.example.com"), "Invalid audience"],
        [tokenFor(url, seed(), 2 * 24 * 60 * minute), "expired"],
        [tokenFor(url, seed(), -5 * minute), "not yet valid"],
      ] as const) {
        const [status, body] = yield* asked(url, auth);
        assert.strictEqual(status, 401, why);
        assert.include(body, why);
      }
      // a page of a browser opened at the address
      assert.strictEqual((yield* asked(url, good))[0], 426);
    }),
  );

  it.live("has an id that says which kind of key it is of", () =>
    Effect.gen(function* () {
      const url = yield* serve();
      const secret = seed();
      const [header, claims] = tokenFor(url, secret).split(".") as [string, string];
      const { iss, ...others } = JSON.parse(Buffer.from(claims, "base64url").toString());
      const statusOf = (iss: string) => {
        const text = `${header}.${Buffer.from(JSON.stringify({ iss, ...others })).toString("base64url")}`;
        const signature = ed25519.sign(new TextEncoder().encode(text), secret);
        const token = `${text}.${Buffer.from(signature).toString("base64url")}`;
        return Effect.map(asked(url, token), ([status]) => status);
      };
      assert.strictEqual(yield* statusOf(iss), 426);
      // the same key, under the name of one of another curve
      const other = Base58.decode(iss.slice("did:key:z".length))!;
      other[0] = 0xe7;
      assert.strictEqual(yield* statusOf(`did:key:z${Base58.encode(other)}`), 401);
      for (const id of ["", "did:key:z", "did:web:example.com", `${iss}l`]) {
        assert.strictEqual(yield* statusOf(id), 401, id);
      }
    }),
  );

  it.live("reads why in the close of its socket, when it asks for that", () =>
    Effect.gen(function* () {
      const url = yield* serve();
      const refused = yield* open(url, { query: { auth: tokenFor("wss://relay.example.com") } });
      const { code, reason } = yield* refused.closed;
      assert.strictEqual(code, 3000);
      assert.include(reason, "Invalid audience");
      const { error } = JSON.parse(yield* Queue.take(refused.heard));
      assert.strictEqual(error.code, 3000);
    }),
  );

  it.live("is who `allow` lets in", () =>
    Effect.gen(function* () {
      const seen: Array<RelayServer.Client> = [];
      const url = yield* serve({
        allow: (client) =>
          Effect.sync(() => {
            seen.push(client);
            return client.projectId === "mine";
          }),
      });
      const [status, body] = yield* asked(url, tokenFor(url));
      assert.deepStrictEqual([status, body], [403, '{"error":"This client is not allowed"}']);
      assert.strictEqual(seen[0]!.origin, "https://example.com");
      const other = yield* open(url, { query: { projectId: "yours" } });
      assert.strictEqual((yield* other.closed).code, 3000);
      const of = seed();
      for (const _ of [1, 2]) {
        const mine = yield* open(url, { of, query: { projectId: "mine" } });
        assert.isString((yield* mine.ask("irn_subscribe", { topic: topic() })).result);
      }
      assert.deepStrictEqual(
        seen.map(({ projectId }) => projectId),
        [undefined, "yours", "mine", "mine"],
      );
      assert.match(seen[2]!.id, /^did:key:z6Mk/);
      assert.strictEqual(seen[3]!.id, seen[2]!.id);
    }),
  );

  it.live("signs for the address it was given, behind a proxy", () =>
    Effect.gen(function* () {
      const url = yield* serve({ url: "wss://relay.example.com", path: "/v1" });
      const asks = (audience: string) =>
        Effect.promise(async () => {
          const query = new URLSearchParams({ auth: tokenFor(audience) }).toString();
          return (await fetch(`${url.replace("ws:", "http:")}/v1?${query}`)).status;
        });
      assert.strictEqual(yield* asks("wss://relay.example.com"), 426);
      assert.strictEqual(yield* asks("wss://relay.example.com/"), 426);
      assert.strictEqual(yield* asks(url), 401);
    }),
  );
});

describe("a client that takes too much", () => {
  it.live("is refused at each limit, and the others are not", () =>
    Effect.gen(function* () {
      const url = yield* serve({
        limits: { message: 10, messagesPerTopic: 2, size: 200_000, topicsPerSocket: 3 },
      });
      const [greedy, other] = [yield* open(url), yield* open(url)];
      const room = topic();
      const leave = (client: Raw, name: string, message = "a") =>
        Effect.map(client.ask("irn_publish", post(name, message)), ({ error }) => error?.data);
      assert.strictEqual(yield* leave(greedy, room, "a".repeat(11)), "PayloadSizeExceeded");
      assert.isUndefined(yield* leave(greedy, room));
      assert.isUndefined(yield* leave(greedy, room));
      assert.strictEqual(yield* leave(greedy, room), "MailboxFull");
      // a twentieth of the whole is 10,000: nine messages more, in as many topics
      const left = yield* Effect.forEach(Array(9), () => leave(greedy, topic()));
      assert.strictEqual(left.filter((why) => why === "MailboxFull").length, 2);
      assert.isUndefined(yield* leave(other, topic()));
      const { error } = yield* greedy.ask("irn_batchSubscribe", {
        topics: [topic(), topic(), topic(), topic()],
      });
      assert.strictEqual(error.data, "TopicLimitExceeded");
      yield* other.ask("irn_subscribe", { topic: room });
      assert.strictEqual(yield* other.message, "a");
    }),
  );

  it.effect("has its place again once what it left is over", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.now());
      const url = yield* serve({ limits: { size: 40_000, keptFor: "1 minute" } });
      const client = yield* open(url);
      const leave = Effect.map(client.ask("irn_publish", post(topic(), "a")), ({ error }) => error);
      assert.isUndefined(yield* leave);
      assert.strictEqual((yield* leave).data, "MailboxFull");
      yield* TestClock.adjust("2 minutes");
      assert.isUndefined(yield* leave);
    }),
  );

  it.live("is read more slowly, and nobody waits for it", () =>
    Effect.gen(function* () {
      const url = yield* serve({ limits: { requestsPerSecond: 20 } });
      const [fast, other] = [yield* open(url), yield* open(url)];
      const from = Date.now();
      const flood = yield* Effect.forkChild(
        Effect.forEach(Array(40), () => fast.ask("irn_subscribe", { topic: topic() }), {
          concurrency: "unbounded",
        }),
      );
      yield* other.ask("irn_subscribe", { topic: topic() });
      assert.isBelow(Date.now() - from, 700);
      assert.isUndefined(flood.pollUnsafe());
      assert.lengthOf(yield* Fiber.join(flood), 40);
      // 20 at once, and the others at 20 a second. A subscription counts for a little more than one
      assert.isAbove(Date.now() - from, 900);
    }),
  );
});

/** A relay a program is on, at an address, with an identity of its own. */
const client = (url: string) =>
  Effect.gen(function* () {
    const kept = yield* store;
    const context = yield* Layer.build(
      Relay.webSocket({ url }).pipe(
        Layer.provide([
          Socket.layerWebSocketConstructorGlobal,
          Layer.succeed(KeyValueStore.KeyValueStore)(kept),
        ]),
      ),
    );
    return Context.get(context, Relay.Relay);
  });

describe("an app and a wallet of this package", () => {
  it.live("find each other over it, and go on once it was started again", () =>
    Effect.gen(function* () {
      const life = yield* Scope.make();
      const url = yield* serve().pipe(Scope.provide(life));
      const [near, far] = [yield* client(url), yield* client(url)];
      const app = yield* start(near, yield* store);
      const { approval, uri } = yield* app.connect();
      const proposal = yield* TestWallet.scan(far, uri);
      const wallet = yield* proposal.approve({ namespaces: TestWallet.approving([1, 8453]) });
      const session = yield* approval;
      const signing = Effect.gen(function* () {
        const asking = yield* Effect.forkChild(
          Signer.signMessage("Hello").pipe(Effect.provide(session.signer)),
        );
        const { method, succeed } = yield* wallet.next;
        assert.strictEqual(method, "personal_sign");
        yield* succeed("0x51");
        assert.strictEqual(yield* Fiber.join(asking), "0x51");
      });
      yield* signing;
      yield* Scope.close(life, Exit.void);
      // the same port, and nothing of what the first one knew: both come back, and say what they follow
      yield* serve({}, Number(new URL(url).port));
      yield* signing;
    }),
  );
});

describe("what a relay says of its clients", () => {
  it.live("is nothing: no token, no topic and no message, in a log or in a span", () =>
    Effect.gen(function* () {
      const written: Array<string> = [];
      const note = Logger.map(Logger.formatJson, (line) => void written.push(line));
      const spans: Array<Tracer.NativeSpan> = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const room = topic();
      yield* Effect.gen(function* () {
        // what a program sets that traces its server: a token is in the address
        const hidden = Layer.succeed(UrlParams.CurrentRedactedNames)(["auth"]);
        const url = yield* serve({}, 0, hidden);
        const [app, wallet] = [yield* open(url), yield* open(url)];
        yield* wallet.ask("irn_subscribe", { topic: room });
        yield* app.ask("irn_publish", post(room, "marker"));
        yield* wallet.message;
        yield* (yield* open(url, { query: { auth: "marker" } })).closed;
        yield* Effect.promise(() => fetch(`${url.replace("ws:", "http:")}/?auth=marker`));
      }).pipe(
        Effect.scoped,
        Effect.withTracer(tracer),
        Effect.provide(Logger.layer([note])),
        Effect.provideService(References.MinimumLogLevel, "All"),
      );
      assert.isNotEmpty(written);
      for (const line of written) assert.strictEqual(JSON.parse(line).level, "DEBUG", line);
      assert.isNotEmpty(spans);
      const all = [...written, ...spans.map(({ attributes }) => JSON.stringify([...attributes]))];
      for (const text of all) {
        for (const secret of ["marker", room, "eyJ"]) assert.notInclude(text, secret);
      }
    }),
  );
});

it.live("two clients of a topic have an id each for it", () =>
  Effect.gen(function* () {
    const url = yield* serve();
    const [one, two] = [yield* open(url), yield* open(url)];
    const room = topic();
    const ids = [
      (yield* one.ask("irn_subscribe", { topic: room })).result,
      (yield* two.ask("irn_subscribe", { topic: room })).result,
    ];
    assert.notStrictEqual(ids[0], ids[1]);
  }),
);
