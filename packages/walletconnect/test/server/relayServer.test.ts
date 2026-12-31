/** The relay on a port, and clients that speak to it as the official SDK does, or as they should not. */
import { assert, describe, it } from "@effect/vitest";
import { ed25519 } from "@noble/curves/ed25519.js";
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Queue,
  References,
  Scope,
  Tracer,
} from "effect";
import { TestClock } from "effect/testing";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as UrlParams from "effect/http/UrlParams";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Signer from "@ethect/core/Signer";
import * as Base58 from "../../src/relay/base58.ts";
import { Relay } from "../../src/relay.ts";
import type { RelayServer } from "../../src/server.ts";
import { get } from "node:http";
import { Socket } from "effect/socket";
import { start, store } from "../harness/app.ts";
import {
  idOf,
  open,
  type Raw,
  request,
  rude,
  seed,
  serve,
  served,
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

/** What a relay logs, by the level of each line. */
const logging = () => {
  const written: Array<string> = [];
  const note = Logger.map(Logger.formatJson, (line) => void written.push(line));
  return {
    lines: (level?: string) =>
      written.filter((line) => level === undefined || JSON.parse(line).level === level),
    logged: <A, E, R>(self: Effect.Effect<A, E, R>) =>
      self.pipe(
        Effect.provide(Logger.layer([note])),
        Effect.provideService(References.MinimumLogLevel, "All"),
      ),
  };
};

/** The client a token is of. */
const idFrom = (token: string): string =>
  JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()).iss;

/** Waits for something to be there. */
const until = <A>(look: () => A | undefined): Effect.Effect<A> =>
  Effect.suspend(() => {
    const found = look();
    return found === undefined
      ? Effect.andThen(Effect.sleep("5 millis"), until(look))
      : Effect.succeed(found);
  });

/** Waits for a connection to be over, on the side of the relay. */
const gone = (wire: { readonly destroyed: boolean }) =>
  until(() => (wire.destroyed ? true : undefined));

/** Sends a text, and gives the next frame that comes. */
const said = ({ heard, send }: Raw, text: string) =>
  Effect.andThen(
    Effect.sync(() => send(text)),
    Queue.take(heard),
  );

describe("a relay on a port", { concurrent: true }, () => {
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
        request("irn_subscribe", { topic: room }, "1e20"),
        request("irn_subscribe", { topic: room }, '"0001766530000000123"'),
        request("constructor", { topic: room }),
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

describe("who may connect to a relay", { concurrent: true }, () => {
  /** What a client reads that asks over HTTP. */
  const asked = (url: string, auth?: string) =>
    Effect.promise(async () => {
      const query = auth === undefined ? "" : `?${new URLSearchParams({ auth }).toString()}`;
      const headers = { origin: "https://example.com" };
      const response = await fetch(`${url.replace("ws:", "http:")}/${query}`, { headers });
      return [response.status, await response.text()] as const;
    });

  /** A token signed now by a new client, that ends `exp` seconds from now, or says what is no time. */
  const tokenWith = (url: string, exp: unknown) => {
    const secret = seed();
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: idFrom(tokenFor(url, secret)),
      aud: url,
      iat: now,
      exp: typeof exp === "number" ? now + exp : exp,
    };
    const text = ["{}", JSON.stringify(claims)]
      .map((part) => Buffer.from(part).toString("base64url"))
      .join(".");
    const signature = ed25519.sign(new TextEncoder().encode(text), secret);
    return `${text}.${Buffer.from(signature).toString("base64url")}`;
  };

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
        // the clocks of two machines may be a minute apart, and no more
        [tokenFor(url, seed(), 24 * 60 * minute + 90), "expired"],
        [tokenFor(url, seed(), -90), "not yet valid"],
      ] as const) {
        const [status, body] = yield* asked(url, auth);
        assert.strictEqual(status, 401, why);
        assert.include(body, why);
      }
      // a page of a browser opened at the address, and clocks that are half a minute apart
      for (const ago of [0, 24 * 60 * minute + 30, -30]) {
        assert.strictEqual((yield* asked(url, tokenFor(url, seed(), ago)))[0], 426);
      }
    }),
  );

  it.live("is no client whose token lasts longer than the relay takes: a week by default", () =>
    Effect.gen(function* () {
      const day = 24 * 60 * minute;
      const statusOf = (url: string, days: number) =>
        Effect.map(asked(url, tokenWith(url, days * day)), ([status]) => status);
      const url = yield* serve();
      for (const days of [1, 7]) assert.strictEqual(yield* statusOf(url, days), 426);
      // the clocks of two machines may be a minute apart here too
      const [status, body] = yield* asked(url, tokenWith(url, 7 * day + 90));
      assert.deepStrictEqual([status, body.includes("lasts too long")], [401, true]);
      const strict = yield* serve({ limits: { tokenLife: "2 days" } });
      assert.strictEqual(yield* statusOf(strict, 2), 426);
      assert.strictEqual(yield* statusOf(strict, 3), 401);
    }),
  );

  it.live("says nothing of a token but what it can read", () =>
    Effect.gen(function* () {
      const url = yield* serve();
      const auth = tokenWith(url, "marker".repeat(50));
      assert.notInclude((yield* asked(url, auth))[1], "marker");
      const { code, reason } = yield* (yield* open(url, { query: { auth } })).closed;
      assert.deepStrictEqual(
        [code, reason],
        [3000, "JWT validation error: JWT Token is expired: 0"],
      );
    }),
  );

  it.live("is a client of this machine, for a relay that does not know its own address", () =>
    Effect.gen(function* () {
      const { lines, logged } = logging();
      yield* Effect.gen(function* () {
        const url = yield* serve();
        /** The status for a token of an address, asked for at the host of that address. */
        const statusOf = (audience: string, host = "relay.example.com") =>
          Effect.callback<number | undefined>((resume) => {
            const path = `/?${new URLSearchParams({ auth: tokenFor(audience) }).toString()}`;
            const { hostname, port } = new URL(url);
            get({ hostname, port, path, headers: { host } }, (response) => {
              response.resume();
              resume(Effect.succeed(response.statusCode));
            });
          });
        for (const own of [
          "ws://localhost:8787",
          "ws://localhost",
          "wss://127.0.0.1:1",
          "ws://127.1.2.3/v1",
          "ws://[::1]:8787",
        ]) {
          assert.strictEqual(yield* statusOf(own), 426, own);
        }
        assert.deepStrictEqual(lines("WARN"), []);
        // whoever stole a token of another relay writes that relay as the host
        for (const other of [
          "wss://relay.example.com",
          "ws://192.168.1.5:8787",
          "ws://localhost.example.com",
          "ws://127.0.0.1.example.com",
          "http://localhost",
          "about:blank",
          "marker",
          "",
        ]) {
          assert.strictEqual(yield* statusOf(other), 401, other);
        }
      }).pipe(Effect.scoped, logged);
      // it is said once, in words of the relay alone
      assert.lengthOf(lines("WARN"), 1);
      assert.include(lines("WARN")[0], "Give it the address clients use");
      assert.notInclude(lines("WARN")[0], "example.com");
    }),
  );

  it.live("has an id that says which kind of key it is of", () =>
    Effect.gen(function* () {
      const url = yield* serve();
      const secret = seed();
      const [header, claims] = tokenFor(url, secret).split(".") as [string, string];
      const { iss, ...others } = JSON.parse(Buffer.from(claims, "base64url").toString());
      const answerTo = (iss: string) => {
        const text = `${header}.${Buffer.from(JSON.stringify({ iss, ...others })).toString("base64url")}`;
        const signature = ed25519.sign(new TextEncoder().encode(text), secret);
        const token = `${text}.${Buffer.from(signature).toString("base64url")}`;
        return asked(url, token);
      };
      assert.strictEqual((yield* answerTo(iss))[0], 426);
      // the same key, under the name of one of another curve
      const other = Base58.decode(iss.slice("did:key:z".length))!;
      const short = `did:key:z${Base58.encode(other.subarray(0, 33))}`;
      other[0] = 0xe7;
      const wrong = `did:key:z${Base58.encode(other)}`;
      for (const id of [wrong, short, "", "did:key:z", "did:web:example.com", `${iss}l`]) {
        const [status, why] = yield* answerTo(id);
        assert.strictEqual(status, 401, id);
        assert.include(why, "Invalid format", id);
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

  it.live("comes from the address that the request has", () =>
    Effect.gen(function* () {
      const seen: Array<string | undefined> = [];
      const url = yield* serve({
        allow: () =>
          Effect.map(HttpServerRequest.HttpServerRequest, ({ headers, remoteAddress }) => {
            seen.push(Option.getOrUndefined(remoteAddress), headers["origin"]);
            return true;
          }),
      });
      yield* asked(url, tokenFor(url));
      assert.deepStrictEqual(seen, ["127.0.0.1", "https://example.com"]);
    }),
  );

  it.live("is refused when `allow` fails, which the log says without its token", () =>
    Effect.gen(function* () {
      const problem = new Error("The database is down");
      const fails = () => Effect.die(problem);
      const throws = () => {
        throw problem;
      };
      for (const allow of [fails, throws]) {
        const { lines, logged } = logging();
        yield* Effect.gen(function* () {
          const url = yield* serve({ allow });
          const [status, body] = yield* asked(url, tokenFor(url));
          assert.strictEqual(status, 500);
          assert.include(body, "cannot say whether the client is allowed");
          // not the code that sends a client away for good
          assert.strictEqual((yield* (yield* open(url)).closed).code, 1011);
        }).pipe(Effect.scoped, logged);
        assert.lengthOf(lines("ERROR"), 2);
        for (const line of lines("ERROR")) assert.include(line, "The database is down");
        for (const line of lines()) assert.notInclude(line, "eyJ");
      }
    }),
  );

  it.effect("is refused when `allow` has not answered in ten seconds", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.now());
      const { lines, logged } = logging();
      yield* Effect.gen(function* () {
        const wondering = yield* Queue.unbounded<string>();
        const url = yield* serve({
          allow: ({ id }) => Effect.andThen(Queue.offer(wondering, id), Effect.never),
        });
        const asking = yield* Effect.forkChild(asked(url, tokenFor(url)));
        yield* Queue.take(wondering);
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual((yield* Fiber.join(asking))[0], 500);
      }).pipe(Effect.scoped, logged);
      assert.include(lines("ERROR")[0], "did not answer in 10 seconds");
    }),
  );

  it.live("may leave while `allow` is asked, and nothing of it stays", () =>
    Effect.gen(function* () {
      const { lines, logged } = logging();
      yield* Effect.gen(function* () {
        const wondering = yield* Queue.unbounded<string>();
        const answer = yield* Deferred.make<boolean>();
        const { url, wires } = yield* served({
          allow: ({ id }) => Effect.andThen(Queue.offer(wondering, id), Deferred.await(answer)),
        });
        const leaving = yield* rude(url, { auth: tokenFor(url) });
        yield* Queue.take(wondering);
        leaving.wire.destroy();
        yield* Deferred.succeed(answer, true);
        yield* gone(wires[0]!);
        const next = yield* open(url);
        assert.isString((yield* next.ask("irn_subscribe", { topic: topic() })).result);
      }).pipe(Effect.scoped, logged);
      assert.deepStrictEqual([...lines("ERROR"), ...lines("WARN")], []);
    }),
  );

  it.live("is not heard any more once it is refused, whatever it goes on sending", () =>
    Effect.gen(function* () {
      const { url, wires } = yield* served();
      const from = Date.now();
      const flood = yield* rude(url, { useOnCloseEvent: "true" });
      const text = "a".repeat(60_000);
      const pour = () => {
        while (!flood.wire.destroyed && flood.write(text));
      };
      flood.wire.on("drain", pour);
      flood.wire.once("connect", () => {
        // what reads the WebSocket goes on by itself after a goodbye: gigabytes in these two seconds
        flood.goodbye();
        pour();
      });
      yield* gone(yield* until(() => wires[0]));
      assert.isBelow(Date.now() - from, 3000);
      // what one read of a socket takes, a few times at most
      assert.isBelow(wires[0]!.bytesRead, 1_000_000);
    }),
  );

  it.live("reads the end at once when it is polite", () =>
    Effect.gen(function* () {
      const url = yield* serve();
      const from = Date.now();
      const refused = yield* open(url, { query: { auth: "" } });
      assert.strictEqual((yield* refused.closed).code, 3000);
      assert.isBelow(Date.now() - from, 1000);
    }),
  );

  it.live("signs for the address it was given, behind a proxy", () => {
    const { lines, logged } = logging();
    return Effect.gen(function* () {
      const url = yield* serve({ url: "wss://relay.example.com", path: "/v1" });
      const asks = (audience: string) =>
        Effect.promise(async () => {
          const query = new URLSearchParams({ auth: tokenFor(audience) }).toString();
          return (await fetch(`${url.replace("ws:", "http:")}/v1?${query}`)).status;
        });
      assert.strictEqual(yield* asks("wss://relay.example.com"), 426);
      assert.strictEqual(yield* asks("wss://relay.example.com/"), 426);
      assert.strictEqual(yield* asks(url), 401);
      // an address that is none is that of nobody
      for (const [own, audiences] of [
        ["relay.example.com", ["relay.example.com", "garbage", "wss://relay.example.com"]],
        ["relay://one.example.com", ["relay://two.example.com", "relay://one.example.com"]],
      ] as const) {
        const wrong = yield* serve({ url: own as "wss://" });
        for (const audience of audiences) {
          assert.strictEqual((yield* asked(wrong, tokenFor(audience)))[0], 401, audience);
        }
      }
      // it knows its address, so there is nothing to say of it
      assert.deepStrictEqual(lines("WARN"), []);
    }).pipe(logged);
  });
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

  it.live("has the limits of the page when one is given as `undefined`", () =>
    Effect.gen(function* () {
      const none = { messagesPerTopic: undefined, topicsPerSocket: undefined, keptFor: undefined };
      const limits = { ...none, requestsPerSecond: 10_000 } as unknown as RelayServer.Limits;
      const url = yield* serve({ limits });
      const client = yield* open(url);
      const room = topic();
      const said = yield* Effect.forEach(Array(101), () =>
        Effect.map(client.ask("irn_publish", post(room, "a")), ({ error }) => error?.data),
      );
      assert.deepStrictEqual(said.indexOf("MailboxFull"), 100);
    }),
  );

  it.live("is let go when it does not read what it is answered", () =>
    Effect.gen(function* () {
      const { url, wires } = yield* served({ limits: { requestsPerSecond: 1_000_000 } });
      const greedy = yield* rude(url, { auth: tokenFor(url) });
      greedy.wire.pause();
      const topics = Array.from({ length: 500 }, topic);
      // each answer has 33 kilobytes, and none is read
      for (let count = 0; count < 400; count++) {
        greedy.write(request("irn_batchSubscribe", { topics }));
      }
      const wire = yield* until(() => wires[0]);
      yield* gone(wire);
      assert.isBelow(wire.bytesWritten, 13_000_000);
    }),
  );

  it.live("is let go when its frame has no end", () =>
    Effect.gen(function* () {
      const { url, wires } = yield* served();
      const greedy = yield* rude(url, { auth: tokenFor(url) });
      const pour = () => {
        while (!greedy.wire.destroyed && greedy.wire.write("a".repeat(60_000)));
      };
      greedy.wire.on("drain", pour);
      greedy.wire.once("connect", () => {
        // a text of 90 megabytes, which Node keeps until its end
        greedy.wire.write(Buffer.from("81ff000000000555550000000000", "hex"));
        pour();
      });
      const wire = yield* until(() => wires[0]);
      yield* gone(wire);
      assert.isBelow(wire.bytesRead, 6_000_000);
    }),
  );

  it.live("finds the relay full, and is let in once another one left", () =>
    Effect.gen(function* () {
      const url = yield* serve({ limits: { sockets: 2 } });
      const [one] = [yield* open(url), yield* open(url)];
      const response = yield* Effect.promise(() =>
        fetch(
          `${url.replace("ws:", "http:")}/?${new URLSearchParams({ auth: tokenFor(url) }).toString()}`,
        ),
      );
      assert.strictEqual(response.status, 503);
      // a code after which a client comes back by itself
      assert.strictEqual((yield* (yield* open(url)).closed).code, 1013);
      one.close();
      yield* one.closed;
      yield* Effect.sleep("50 millis");
      const next = yield* open(url);
      assert.isString((yield* next.ask("irn_subscribe", { topic: topic() })).result);
    }),
  );

  it.live("has so many sockets, and the others are let in", () =>
    Effect.gen(function* () {
      const url = yield* serve({ limits: { socketsPerClient: 2 } });
      const of = seed();
      const [one] = [yield* open(url, { of }), yield* open(url, { of })];
      assert.strictEqual((yield* (yield* open(url, { of })).closed).code, 1013);
      yield* (yield* open(url)).ask("irn_subscribe", { topic: topic() });
      one.close();
      yield* one.closed;
      yield* Effect.sleep("50 millis");
      yield* (yield* open(url, { of })).ask("irn_subscribe", { topic: topic() });
    }),
  );

  it.live("reads, and never says so: it is let go when there is no room for others", () =>
    Effect.gen(function* () {
      const url = yield* serve({ limits: { size: 20_000, unacknowledged: 20_000 } });
      const [app, silent, good] = [
        yield* open(url),
        yield* open(url, { reads: false }),
        yield* open(url),
      ];
      const rooms = [topic(), topic()] as const;
      yield* silent.ask("irn_subscribe", { topic: rooms[0] });
      yield* good.ask("irn_subscribe", { topic: rooms[1] });
      const publish = (name: string) =>
        app.ask("irn_publish", { topic: name, message: "m".repeat(14_000), tag: 1108, ttl: 300 });
      assert.isTrue((yield* publish(rooms[0])).result);
      for (let count = 0; count < 3; count++) assert.isTrue((yield* publish(rooms[1])).result);
      const { code, reason } = yield* silent.closed;
      assert.deepStrictEqual([code, reason], [1008, "This client does not say what it read"]);
    }),
  );

  it.live("is read more slowly, and nobody waits for it", () =>
    Effect.gen(function* () {
      const url = yield* serve({ limits: { requestsPerSecond: 80 } });
      const [fast, other] = [yield* open(url), yield* open(url)];
      const from = Date.now();
      const flood = yield* Effect.forkChild(
        Effect.forEach(Array(110), () => fast.ask("irn_subscribe", { topic: topic() }), {
          concurrency: "unbounded",
        }),
      );
      yield* other.ask("irn_subscribe", { topic: topic() });
      assert.isUndefined(flood.pollUnsafe());
      assert.lengthOf(yield* Fiber.join(flood), 110);
      // 80 at once, and the others at 80 a second. A subscription counts for a little more than one
      assert.isAbove(Date.now() - from, 400);
    }),
  );
});

/** A relay a program is on, at an address, with an identity of its own. */
const client = (url: string) =>
  Effect.gen(function* () {
    const kept = yield* store;
    const context = yield* Layer.build(
      Relay.webSocket(url).pipe(
        Layer.provide([
          Layer.succeed(KeyValueStore.KeyValueStore)(kept),
          Socket.layerWebSocketConstructorGlobal,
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
        const hidden = Layer.effect(UrlParams.CurrentRedactedNames)(
          Effect.map(UrlParams.CurrentRedactedNames, (names) => [...names, "auth"]),
        );
        const url = yield* serve({}, 0, hidden);
        const [app, wallet] = [yield* open(url), yield* open(url)];
        yield* wallet.ask("irn_subscribe", { topic: room });
        yield* app.ask("irn_publish", post(room, "marker"));
        yield* wallet.message;
        yield* (yield* open(url, { query: { auth: "marker" } })).closed;
        yield* Effect.promise(() =>
          fetch(`${url.replace("ws:", "http:")}/?auth=marker&sig=marker`),
        );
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
