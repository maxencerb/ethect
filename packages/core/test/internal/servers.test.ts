import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { send, servers, within } from "../../src/internal/http.ts";
import { type Answer, json, serve } from "../call/ccip/gateway.ts";
import { clients, until } from "../harness/clients.ts";
import { cut } from "../harness/cut.ts";
import { recorded } from "../harness/leaks.ts";
import * as MockFetch from "../harness/mockFetch.ts";

// A server that a contract names, or a record: it is asked what the lookup asks, and is told
// nothing of the program, whatever the program tells its own servers.

/** Asks `url` as a lookup does, for a program that names its host. */
const asking = (url: string, options?: Parameters<typeof send>[2]) =>
  Effect.flatMap(servers([new URL(url).host]), (of) =>
    Effect.flatMap(within(of), (http) => send(http, url, options)),
  );

const hello: Answer = (_, response) => json(response, { data: "0x" });

/** A server that sends to another one, with something of its own in the address. */
const moved = Effect.gen(function* () {
  const other = yield* serve(hello);
  const server = yield* serve(
    ({ url }, response) =>
      void response
        .writeHead(302, { location: `${other.url}${url}?token=of-the-other` })
        .end("Moved"),
  );
  return { other, server };
});

describe.each(clients)("a server of a lookup, asked with %s", (_, client) => {
  it.live("is told nothing of the program: no trace goes with the request", () =>
    Effect.gen(function* () {
      const { requests, url } = yield* serve(hello);
      const asked = Effect.andThen(asking(`${url}/a?b=c`), asking(url, { body: { data: "0x" } }));
      const { spans } = yield* recorded(
        asked.pipe(Effect.withSpan("a click"), Effect.provide(client)),
      );
      assert.deepStrictEqual(
        requests.map(({ body, method, url }) => [method, url, body]),
        [
          ["GET", "/a?b=c", ""],
          ["POST", "/", '{"data":"0x"}'],
        ],
      );
      for (const { headers } of requests) {
        for (const name of ["traceparent", "b3", "cookie"]) assert.notProperty(headers, name);
      }
      // each has a span of ours, and none of the client, which holds the URL
      assert.notInclude(spans, "http.client");
      assert.notInclude(spans, "b=c");
    }).pipe(Effect.scoped),
  );

  it.live("is not followed to a host that was not checked", () =>
    Effect.gen(function* () {
      const { other, server } = yield* moved;
      const why = yield* Effect.flip(asking(server.url)).pipe(Effect.provide(client));
      assert.strictEqual(why, `it redirects to ${other.host}, and is not followed`);
      assert.lengthOf(other.requests, 0);
    }).pipe(Effect.scoped),
  );

  it.live("is followed where an answer may be elsewhere, as a picture is", () =>
    Effect.gen(function* () {
      const { other, server } = yield* moved;
      const { body } = yield* asking(server.url, { redirect: "follow" }).pipe(
        Effect.provide(client),
      );
      assert.strictEqual(body, '{"data":"0x"}');
      assert.lengthOf(other.requests, 1);
    }).pipe(Effect.scoped),
  );

  it.live("is read up to 10 MiB, and let go there", () =>
    Effect.gen(function* () {
      let [sent, isClosed] = [0, false];
      const chunk = "a".repeat(1024 * 1024);
      const endless = yield* serve((_, response) => {
        const more = (): void => {
          if (isClosed) return;
          sent += chunk.length;
          if (response.write(chunk)) setImmediate(more);
          else response.once("drain", more);
        };
        response.on("close", () => (isClosed = true));
        more();
      });
      const why = yield* Effect.flip(asking(endless.url)).pipe(Effect.provide(client));
      assert.strictEqual(why, "the lookup has read its 10 MiB of answers");
      yield* until(() => isClosed);
      // what was on its way is more than what was read, and is not without end
      assert.isBelow(sent, 40 * chunk.length);
    }).pipe(Effect.scoped),
  );

  it.live("is let go when nobody waits any more, in the middle of its answer", () =>
    Effect.gen(function* () {
      let [begun, isClosed] = [false, false];
      const slow = yield* serve((_, response) => {
        response.on("close", () => (isClosed = true));
        response.writeHead(200).write("{");
        begun = true;
      });
      const asked = yield* Effect.forkChild(asking(slow.url).pipe(Effect.provide(client)));
      yield* until(() => begun);
      yield* Effect.sleep(20);
      assert.isFalse(isClosed);
      yield* Fiber.interrupt(asked);
      yield* until(() => isClosed);
    }).pipe(Effect.scoped),
  );

  it.live("has no answer in a 204", () =>
    Effect.gen(function* () {
      const { url } = yield* serve((_, response) => void response.writeHead(204).end());
      const answer = yield* asking(url).pipe(Effect.provide(client));
      assert.deepStrictEqual(answer, { status: 204, json: false, body: "" });
    }).pipe(Effect.scoped),
  );
});

describe("what fetch is told of a server of a lookup", () => {
  const options = {
    redirect: "follow",
    credentials: "include",
    referrerPolicy: "no-referrer",
    headers: { "x-key": "of the program" },
  } as const satisfies RequestInit;
  const init = Layer.succeed(FetchHttpClient.RequestInit)(options);

  it.effect.each([
    ["around it", init, Layer.empty],
    ["beside the client", Layer.empty, init],
  ] as const)(
    "is its own on cookies, headers and redirects, before the RequestInit %s",
    ([, around, beside]) =>
      Effect.gen(function* () {
        const inits: Array<RequestInit> = [];
        const server = MockFetch.make(({ init }) => {
          inits.push(init);
          return Effect.succeed(new Response("{}"));
        });
        yield* asking("https://gateway.test/").pipe(
          Effect.provide(around),
          Effect.provide(Layer.merge(server, beside)),
        );
        yield* asking("https://gateway.test/", { redirect: "follow" }).pipe(
          Effect.provide(around),
          Effect.provide(Layer.merge(server, beside)),
        );
        for (const [index, redirect] of (["manual", "follow"] as const).entries()) {
          assert.deepInclude(inits[index], {
            method: "GET",
            redirect,
            credentials: "omit",
            referrerPolicy: "no-referrer",
          });
          assert.deepStrictEqual([...new Headers(inits[index]!.headers)], []);
        }
      }),
  );
});

describe("the sixteen places of a layer", () => {
  /** The servers of a layer, asked over a client that answers all but the first ones. */
  const layerWith = Effect.fnUntraced(function* (silent: number) {
    let asked = 0;
    const client = MockFetch.make(() =>
      Effect.suspend(() =>
        ++asked > silent ? Effect.succeed(Response.json({ data: "0x" })) : Effect.never,
      ),
    );
    const of = yield* Effect.provide(servers(undefined), client);
    const lookup = Effect.flatMap(within(of), (http) => send(http, "https://gateway.test/"));
    return { lookup, asked: () => asked };
  });

  it.effect("are given back when the requests that had them were cut", () =>
    Effect.gen(function* () {
      const { asked, lookup } = yield* layerWith(16);
      for (let each = 0; each < 16; each++) yield* cut(lookup);
      assert.strictEqual(asked(), 16);
      yield* TestClock.adjust("5 seconds");
      const early = yield* Effect.forkChild(lookup, { startImmediately: true });
      yield* TestClock.adjust("4 seconds");
      assert.isUndefined(early.pollUnsafe());
      assert.strictEqual(asked(), 16);
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual((yield* Fiber.join(early)).status, 200);
      assert.strictEqual((yield* lookup).status, 200);
    }),
  );

  it.effect("are sixteen again once a late one ends after all", () =>
    Effect.gen(function* () {
      const { asked, lookup } = yield* layerWith(Infinity);
      const late = yield* cut(lookup);
      assert.strictEqual(asked(), 1);
      yield* TestClock.adjust("11 seconds");
      const all = yield* Effect.forEach(Array.from({ length: 20 }), () =>
        Effect.forkChild(Effect.exit(lookup), { startImmediately: true }),
      );
      yield* TestClock.adjust("1 second");
      assert.strictEqual(asked(), 17);
      yield* Fiber.interrupt(late);
      yield* TestClock.adjust("8 seconds");
      assert.strictEqual(asked(), 17);
      // they had their ten seconds: the four that waited are asked
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual(asked(), 21);
      yield* Fiber.interruptAll(all);
    }),
  );
});
