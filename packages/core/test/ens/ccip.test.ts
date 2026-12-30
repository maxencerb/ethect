import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Redacted } from "effect";
import { TestClock } from "effect/testing";
import {
  decodeAbiParameters,
  encodeAbiParameters,
  encodeErrorResult,
  encodeFunctionData,
  parseAbi,
} from "viem";
import { Call, type Hex, Transport } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import * as FakeHttp from "./fakeHttp.ts";
import * as Names from "./names.ts";
import { unbatched } from "./recorded.ts";
import { alone } from "../harness/transports.ts";

// The bounds of an offchain lookup, with a reader and servers that are both scripted.

const batchAbi = parseAbi([
  "struct Query { address sender; string[] urls; bytes data; }",
  "function query(Query[] queries) view returns (bool[] failures, bytes[] responses)",
  "error HttpError(uint16 status, string message)",
  "error Error(string message)",
]);

const CALLBACK = "0xaabbccdd";
const EXTRA = "0x5678";
const text = (value: string) => encodeAbiParameters([{ type: "string" }], [value]);
const record = (value: string) => FakeHttp.json({ data: text(value) });

/** A read that reverts with a lookup for `urls`. */
const lookup = (urls: ReadonlyArray<string>, callData: Hex.Hex = "0x1234") =>
  Names.reverting({
    abi: Names.universal,
    errorName: "OffchainLookup",
    args: [Names.UNIVERSAL, [...urls], callData, CALLBACK, EXTRA],
  });

/** The response a callback was given, from its calldata. */
const responseOf = (request: Call.Request): Hex.Hex =>
  decodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], `0x${request.data.slice(10)}`)[0];

/** The transport of a read that a scripted reader answers. */
const nobody = Transport.Transport.of({ request: () => Effect.die("only the reader is asked") });

/** Names whose first read asks for a lookup, and whose callback returns what the gateway answered. */
const names = (
  first: ReturnType<typeof lookup>,
  http: NonNullable<Parameters<typeof Names.make>[0]["http"]>,
) =>
  Names.make({
    http,
    answer: (request, index) => (index === 0 ? first : Names.resolved(responseOf(request))),
  });

describe("an offchain lookup", () => {
  it.effect("calls back the contract with the answer and the extra data, at the same block", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => record("ok"));
      const ens = names(lookup(["https://gateway.test/{data}"]), http);
      const found = yield* Effect.provide(Ens.text("a.eth", "url"), ens.layer);
      assert.deepStrictEqual(found, Option.some("ok"));
      assert.deepStrictEqual(ens.requests[1], {
        to: Names.UNIVERSAL,
        // callbackFunction(response, extraData), as viem encodes it
        data: `${CALLBACK}${encodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], [text("ok"), EXTRA]).slice(2)}`,
        block: "latest",
        batch: true,
        follow: false,
      });
      assert.deepStrictEqual(
        http.requests.map(({ url }) => url),
        ["https://gateway.test/0x1234"],
      );
    }),
  );

  it.effect("a gateway has ten seconds: after that the next one is asked", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(({ url }) =>
        url.startsWith("https://slow.test") ? Effect.never : record("in time"),
      );
      const ens = names(lookup(["https://slow.test/{data}", "https://fast.test/{data}"]), http);
      const fiber = yield* Effect.forkChild(Effect.provide(Ens.text("a.eth", "url"), ens.layer));
      yield* TestClock.adjust("9 seconds");
      assert.strictEqual(http.requests.length, 1);
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* Fiber.join(fiber), Option.some("in time"));
      assert.strictEqual(http.requests.length, 2);
    }),
  );

  it.effect("a gateway that never answers fails the lookup in ten seconds", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => Effect.never);
      const ens = names(lookup(["https://slow.test/{data}"]), http);
      const fiber = yield* Effect.forkChild(
        Effect.flip(Effect.provide(Ens.text("a.eth", "url"), ens.layer)),
      );
      yield* TestClock.adjust("10 seconds");
      const error = yield* Fiber.join(fiber);
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://slow.test/{data} gave no answer: it did not answer within 10 seconds",
      );
    }),
  );

  it.effect("a lookup has thirty seconds, however many gateways never answer", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => Effect.never);
      const urls = Array.from({ length: 60 }, (_, index) => `https://slow${index}.test/{data}`);
      const ens = names(lookup(urls), http);
      const fiber = yield* Effect.forkChild(
        Effect.flip(Effect.provide(Ens.text("a.eth", "url"), ens.layer)),
      );
      yield* TestClock.adjust("29 seconds");
      assert.isUndefined(fiber.pollUnsafe());
      yield* TestClock.adjust("1 second");
      const error = yield* Fiber.join(fiber);
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://slow59.test/{data} gave no answer: the lookup has taken its 30 seconds",
      );
      // three had their ten seconds, and the others were not asked
      assert.strictEqual(http.requests.length, 3);
    }),
  );

  it.effect("the last gateway has what is left of the thirty seconds", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(({ url }) =>
        url.startsWith("https://down")
          ? Effect.delay(Effect.succeed(new Response("", { status: 503 })), "9 seconds")
          : Effect.never,
      );
      const urls = ["down1", "down2", "down3", "slow"].map((host) => `https://${host}.test/{data}`);
      const ens = names(lookup(urls), http);
      const fiber = yield* Effect.forkChild(
        Effect.flip(Effect.provide(Ens.text("a.eth", "url"), ens.layer)),
      );
      yield* TestClock.adjust("27 seconds");
      assert.strictEqual(http.requests.length, 4);
      yield* TestClock.adjust("3 seconds");
      const error = yield* Fiber.join(fiber);
      assert.strictEqual(
        error.message,
        "The gateway https://slow.test/{data} gave no answer: the lookup has taken its 30 seconds",
      );
    }),
  );

  it.effect("the lookups that follow one another share the thirty seconds", () =>
    Effect.gen(function* () {
      // each gateway answers just in time, and each callback asks for one more lookup
      const http = FakeHttp.make(() => Effect.delay(Effect.succeed(record("more")), "9 seconds"));
      const ens = Names.make({ http, answer: () => lookup(["https://gateway.test/{data}"]) });
      const fiber = yield* Effect.forkChild(
        Effect.flip(Effect.provide(Ens.text("a.eth", "url"), ens.layer)),
      );
      yield* TestClock.adjust("29 seconds");
      assert.isUndefined(fiber.pollUnsafe());
      yield* TestClock.adjust("1 second");
      const error = yield* Fiber.join(fiber);
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://gateway.test/{data} gave no answer: the lookup has taken its 30 seconds",
      );
      assert.strictEqual(http.requests.length, 4);
    }),
  );

  it.effect("its time starts at the first gateway: a slow node takes none of it", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => Effect.delay(Effect.succeed(record("ok")), "9 seconds"));
      const ens = Names.make({
        http,
        answer: (request, index) =>
          index === 0
            ? Effect.delay(lookup(["https://gateway.test/{data}"]), "1 minute")
            : Names.resolved(responseOf(request)),
      });
      const fiber = yield* Effect.forkChild(Effect.provide(Ens.text("a.eth", "url"), ens.layer));
      yield* TestClock.adjust("1 minute");
      yield* TestClock.adjust("9 seconds");
      assert.deepStrictEqual(yield* Fiber.join(fiber), Option.some("ok"));
    }),
  );

  it.effect("the answers of a lookup are read up to 10 MiB, all together", () =>
    Effect.gen(function* () {
      const large = "ab".repeat(3 * 1024 * 1024);
      // three answers of 6 MiB that are no answer: the second is not read to its end
      const http = FakeHttp.make(() => new Response(large, { status: 500 }));
      const urls = ["one", "two", "three"].map((host) => `https://${host}.test/{data}`);
      const ens = names(lookup(urls), http);
      const error = yield* Effect.flip(Effect.provide(Ens.text("a.eth", "url"), ens.layer));
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://three.test/{data} gave no answer: the lookup has sent and read its 10 MiB",
      );
    }),
  );

  it.effect("a lookup makes 256 requests at most, however many gateways it is told to ask", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => new Response("down", { status: 500 }));
      const urls = Array.from({ length: 300 }, (_, index) => `https://gateway${index}.test/{data}`);
      const ens = names(lookup(urls), http);
      const error = yield* Effect.flip(Effect.provide(Ens.text("a.eth", "url"), ens.layer));
      assert.strictEqual(http.requests.length, 256);
      assert.strictEqual(
        error.message,
        "The gateway https://gateway299.test/{data} gave no answer: the lookup has made its 256 requests",
      );
    }),
  );

  it.effect(
    "a URL is asked up to 64 kB, once it is filled, and is not made when it is longer",
    () =>
      Effect.gen(function* () {
        const http = FakeHttp.make(() => record("ok"));
        const start = "https://gateway.test/";
        const data: Hex.Hex = `0x${"ab".repeat(20_000)}`;
        const asked = (url: string) =>
          Effect.provide(Ens.text("a.eth", "url"), names(lookup([url], data), http).layer);
        yield* asked(`${start}{data}`);
        assert.strictEqual(http.requests[0]!.url, `${start}${data}`);
        // the third would be 600 MB: more than a text can hold
        for (const url of [
          `${start}{data}{data}`,
          start + "a".repeat(70_000),
          start + "{data}".repeat(15_000),
        ]) {
          const error = yield* Effect.flip(asked(url));
          assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
          assert.isTrue(error.message.endsWith("gave no answer: its URL is longer than 64 kB"));
        }
        assert.lengthOf(http.requests, 1);
      }),
  );

  it.effect("what a lookup sends to gateways is in its 10 MiB, with what it reads", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => new Response("down", { status: 500 }));
      const urls = Array.from({ length: 30 }, (_, index) => `https://gateway${index}.test/`);
      const ens = names(lookup(urls, `0x${"ab".repeat(512 * 1024)}`), http);
      const error = yield* Effect.flip(Effect.provide(Ens.text("a.eth", "url"), ens.layer));
      assert.include(error.message, "the lookup has sent and read its 10 MiB");
      assert.lengthOf(http.requests, 9);
    }),
  );

  it.effect("every place of the URL template is filled, the second as the first", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => record("ok"));
      const template = "https://gateway.test/{sender}/{data}?again={data}&of={sender}";
      yield* Effect.provide(Ens.text("a.eth", "url"), names(lookup([template]), http).layer);
      const { UNIVERSAL } = Names;
      assert.deepStrictEqual(
        http.requests.map(({ url }) => url),
        [`https://gateway.test/${UNIVERSAL}/0x1234?again=0x1234&of=${UNIVERSAL}`],
      );
    }),
  );

  it.effect("an error is read as JSON only when it says it is", () =>
    Effect.gen(function* () {
      const body = JSON.stringify({ message: "not here" });
      const messageOf = (response: () => Response) =>
        Ens.text("a.eth", "url").pipe(
          Effect.provide(
            names(lookup(["https://gateway.test/{data}"]), FakeHttp.make(response)).layer,
          ),
          Effect.flip,
          Effect.map(({ message }) => message),
        );
      const start = "The gateway https://gateway.test/{data} answered with HTTP status 500";
      const plain = { status: 500, headers: { "content-type": "text/plain" } };
      assert.strictEqual(yield* messageOf(() => new Response(body, plain)), start);
      const json = () => FakeHttp.json({ message: "not here" }, 500);
      assert.strictEqual(yield* messageOf(json), `${start}: not here`);
    }),
  );

  it.effect(
    "the text of a server and of a contract is cut, on one line, its controls as codes",
    () =>
      Effect.gen(function* () {
        const [escape, turn] = [String.fromCharCode(27), String.fromCodePoint(0x202e)];
        const http = FakeHttp.make(() =>
          FakeHttp.json({ message: `${escape}[31mred\n${turn}${"x".repeat(300)}` }, 500),
        );
        const ens = names(lookup([`https://gateway.test/{data}?${escape}[2J`]), http);
        const error = yield* Effect.flip(Effect.provide(Ens.text("a.eth", "url"), ens.layer));
        assert.strictEqual(
          error.message,
          `The gateway https://gateway.test/{data}?<U+001B>[2J answered with HTTP status 500: <U+001B>[31mred <U+202E>${"x".repeat(190)}…`,
        );
      }),
  );

  it.effect("a gateway is told nothing of the program: no trace header goes with the request", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => record("ok"));
      const ens = names(lookup(["https://gateway.test/{data}"]), http);
      yield* Effect.provide(Ens.text("a.eth", "url"), ens.layer).pipe(
        Effect.withSpan("the program"),
      );
      assert.deepStrictEqual(
        http.requests.map(({ headers }) => headers),
        [{}],
      );
    }),
  );
});

describe("the hosts of Ens.layer", () => {
  const urls = ["https://elsewhere.test/{data}", "https://names.example.com/{data}"];

  it.effect("only those are asked, and a refusal is an EnsError as any other", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => record("found"));
      const answer = (request: Call.Request, index: number) =>
        index === 0 ? lookup(urls) : Names.resolved(responseOf(request));
      const allowed = Names.make({ http, answer, hosts: ["names.example.com"] });
      const found = yield* Effect.provide(Ens.text("a.eth", "url"), allowed.layer);
      assert.deepStrictEqual(found, Option.some("found"));
      assert.deepStrictEqual(
        http.requests.map(({ url }) => new URL(url).host),
        ["names.example.com"],
      );
      const none = Names.make({ http, answer, hosts: [] });
      const error = yield* Effect.flip(Effect.provide(Ens.text("a.eth", "url"), none.layer));
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://names.example.com/{data} gave no answer: names.example.com is not one of the hosts the program allows",
      );
      assert.strictEqual(http.requests.length, 1);
    }),
  );

  // the names have the hosts of `Ens.layer`, and the reads of the program those of `Call.ccipRead`
  it.effect.each([
    { at: "neither", asked: "any.test", own: "any.test" },
    { at: "Ens.layer", ens: ["NAMES.test"], asked: "names.test", own: "any.test" },
    { at: "Call.ccipRead", reads: ["reads.test"], asked: "any.test", own: "reads.test" },
    {
      at: "both",
      ens: ["names.test"],
      reads: ["reads.test"],
      asked: "names.test",
      own: "reads.test",
    },
  ])("over a Call.ccipRead, with hosts at $at: $asked is asked for a name", (pair) =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => record("found"));
      const hosts = () => http.requests.map(({ url }) => new URL(url).host);
      const servers = lookup(["any.test", "reads.test", "names.test"].map((h) => `https://${h}/`));
      const answer = (request: Call.Request) =>
        request.data.startsWith(CALLBACK) ? Names.resolved(responseOf(request)) : servers;
      const follows = Call.ccipRead({ hosts: pair.reads }).pipe(Layer.provide(http.layer));
      const names = Names.make({
        http,
        answer,
        ...(pair.ens && { hosts: pair.ens }),
        over: (reader) => Layer.provide(follows, reader),
      });
      const found = yield* Effect.provide(Ens.text("a.eth", "url"), names.layer);
      assert.deepStrictEqual(found, Option.some("found"));
      assert.deepStrictEqual(hosts(), [pair.asked]);

      const node = Call.reader({
        call: (request) => {
          const answered = answer(request);
          return typeof answered === "string" ? Effect.succeed(answered) : answered;
        },
      });
      yield* Call.raw({ to: Names.UNIVERSAL, data: "0x01" }).pipe(
        Effect.provide(Layer.provide(follows, node)),
        Effect.provideService(Transport.Transport, nobody),
      );
      assert.deepStrictEqual(hosts(), [pair.asked, pair.own]);
    }),
  );

  it.effect("over a Call.ccipRead, a gateway with no answer is still an EnsError", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({}, 503));
      const follows = Call.ccipRead().pipe(Layer.provide(http.layer));
      const names = Names.make({
        http,
        answer: () => lookup(["https://names.test/"]),
        over: (reader) => Layer.provide(follows, reader),
      });
      const error = yield* Effect.flip(Effect.provide(Ens.text("a.eth", "url"), names.layer));
      assert.strictEqual((error as Ens.Error).reason?._tag, "Gateway");
      assert.lengthOf(http.requests, 1);
    }),
  );
});

describe("what fetch is told of a lookup", () => {
  /** Effect's client over a `fetch` whose server answers every request with a redirect, as the platform's handles one. */
  const redirecting = (asked: Array<RequestInit>) =>
    MockFetch.over(async (_, init = {}) => {
      asked.push(init);
      if (init.redirect === "manual") {
        return new Response(null, { status: 302, headers: { location: "https://b.test/?key=1" } });
      }
      // followed: this is what the server it was sent to answers
      return FakeHttp.json({ data: text("from elsewhere") });
    });

  it.effect("no cookie and no redirect", () =>
    Effect.gen(function* () {
      const asked: Array<RequestInit> = [];
      const ens = names(lookup(["https://gateway.test/{data}"]), { layer: redirecting(asked) });
      const error = yield* Effect.flip(Effect.provide(Ens.text("a.eth", "url"), ens.layer));
      assert.deepStrictEqual(
        asked.map(({ credentials, redirect }) => ({ credentials, redirect })),
        [{ credentials: "omit", redirect: "manual" }],
      );
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://gateway.test/{data} gave no answer: it redirects to b.test, and is not followed",
      );
    }),
  );
});

describe("a batch of lookups, answered here", () => {
  const SENDER = "0x00000000000000000000000000000000000000d1";
  const query = (urls: ReadonlyArray<string>, data: Hex.Hex) =>
    ({ sender: SENDER, urls: [...urls], data }) as const;
  const batch = (...queries: ReadonlyArray<ReturnType<typeof query>>) =>
    encodeFunctionData({ abi: batchAbi, functionName: "query", args: [queries] });
  const answers = (request: Call.Request) =>
    decodeAbiParameters([{ type: "bool[]" }, { type: "bytes[]" }], responseOf(request));
  const failed = (status?: number) =>
    status === undefined
      ? encodeErrorResult({ abi: batchAbi, errorName: "Error", args: ["HTTP request failed."] })
      : encodeErrorResult({
          abi: batchAbi,
          errorName: "HttpError",
          args: [status, "HTTP request failed."],
        });

  it.effect(
    "each query is answered by its own gateways, and a failure is told as viem tells it",
    () =>
      Effect.gen(function* () {
        const http = FakeHttp.make(({ url }) => {
          if (url.includes("missing")) return FakeHttp.json({ message: "not found" }, 404);
          if (url.includes("down")) return new Response("", { status: 503 });
          if (url.includes("gone")) return Effect.fail("connection refused");
          return FakeHttp.json({ data: `0x${url.slice(-4)}` });
        });
        const queries = batch(
          query(["https://one.test/{sender}/{data}"], "0x1111"),
          query(["https://missing.test/{data}", "https://never-asked.test/{data}"], "0x2222"),
          query(["https://down.test/{data}", "https://two.test/{data}"], "0x3333"),
          query(["https://down.test/{data}"], "0x4444"),
          query(["https://gone.test/{data}"], "0x5555"),
        );
        const ens = names(lookup(["x-batch-gateway:true"], queries), http);
        yield* Effect.provide(Ens.text("a.eth", "url"), ens.layer).pipe(Effect.ignore);
        assert.deepStrictEqual(answers(ens.requests[1]!), [
          [false, true, false, true, true],
          ["0x1111", failed(404), "0x3333", failed(503), failed()],
        ]);
        assert.isFalse(http.requests.some(({ url }) => url.includes("never-asked")));
        assert.isTrue(http.requests.some(({ url }) => url === `https://one.test/${SENDER}/0x1111`));
      }),
  );

  it.effect("a query that is a batch is answered in turn, four deep at most", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(({ url }) => FakeHttp.json({ data: `0x${url.slice(-4)}` }));
      const nested = (depth: number): Hex.Hex =>
        depth === 0
          ? batch(query(["https://gateway.test/{data}"], "0xaaaa"))
          : batch(query(["x-batch-gateway:true"], nested(depth - 1)));
      // three batches inside the first are answered
      const deep = names(lookup(["x-batch-gateway:true"], nested(3)), http);
      yield* Effect.provide(Ens.text("a.eth", "url"), deep.layer).pipe(Effect.ignore);
      assert.deepStrictEqual(answers(deep.requests[1]!)[0], [false]);
      assert.strictEqual(http.requests.length, 1);
      // a fourth is not: the query fails, and so does the read when the contract reverts
      const deeper = Names.make({
        http,
        answer: (_, index) =>
          index === 0
            ? lookup(["x-batch-gateway:true"], nested(4))
            : Names.reverting({ abi: Names.universal, errorName: "ResolverError", args: ["0x"] }),
      });
      const error = yield* Effect.flip(Effect.provide(Ens.text("a.eth", "url"), deeper.layer));
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(error.message, "Batches of lookups are nested more than 4 deep");
      assert.strictEqual(http.requests.length, 1);
    }),
  );

  it.effect("a batch has the thirty seconds of one lookup, with the batches it holds", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => Effect.never);
      const slow = (index: number) =>
        query(
          [1, 2, 3, 4].map((n) => `https://slow${index}-${n}.test/{data}`),
          "0xaaaa",
        );
      const forty = batch(...Array.from({ length: 40 }, (_, index) => slow(index)));
      const ens = Names.make({
        http,
        answer: (_, index) =>
          index === 0
            ? lookup(["x-batch-gateway:true"], batch(query(["x-batch-gateway:true"], forty)))
            : Names.reverting({ abi: Names.universal, errorName: "ResolverError", args: ["0x"] }),
      });
      const fiber = yield* Effect.forkChild(
        Effect.flip(Effect.provide(Ens.text("a.eth", "url"), ens.layer)),
      );
      yield* TestClock.adjust("29 seconds");
      assert.isUndefined(fiber.pollUnsafe());
      yield* TestClock.adjust("1 second");
      const error = yield* Fiber.join(fiber);
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://slow0-4.test/{data} gave no answer: the lookup has taken its 30 seconds",
      );
      // four queries at a time, three gateways each
      assert.strictEqual(http.requests.length, 12);
    }),
  );

  it.effect("a batch that is none is a resolver that misbehaves", () =>
    Effect.gen(function* () {
      const ens = names(lookup(["x-batch-gateway:true"], "0x1234"), FakeHttp.none);
      const error = yield* Effect.flip(Effect.provide(Ens.text("a.eth", "url"), ens.layer));
      assert.strictEqual((error as Ens.Error).reason._tag, "Resolver");
      assert.strictEqual(
        error.message,
        "The contract asked for a batch of lookups that does not decode",
      );
    }),
  );

  it.effect("when the contract gets over a gateway that did not answer, so does the read", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => new Response("", { status: 503 }));
      const queries = batch(query(["https://down.test/{data}"], "0x1111"));
      const ens = Names.make({
        http,
        answer: (_, index) =>
          index === 0 ? lookup(["x-batch-gateway:true"], queries) : Names.resolved(text("anyway")),
      });
      const found = yield* Effect.provide(Ens.text("a.eth", "url"), ens.layer);
      assert.deepStrictEqual(found, Option.some("anyway"));
    }),
  );
});

describe("the URL of the node is a secret", () => {
  const MARKER = "s3cr3t-k3y-of-the-node";
  const url = Redacted.make(`https://rpc.test/v2/${MARKER}`);
  const written = (value: unknown) => `${String(value)} ${JSON.stringify(value)}`;

  it.effect("it is in no failure of a lookup, and no gateway is told it", () =>
    Effect.gen(function* () {
      // the node answers every read with a lookup, and the gateway with an error that repeats what it got
      const node = MockHttp.make((body) =>
        Effect.succeed(
          MockHttp.json(
            MockHttp.error(
              body,
              3,
              "execution reverted",
              encodeErrorResult({
                abi: Names.universal,
                errorName: "OffchainLookup",
                args: [
                  body.params[0].to,
                  ["https://gateway.test/{sender}/{data}"],
                  "0x1234",
                  CALLBACK,
                  EXTRA,
                ],
              }),
            ),
          ),
        ),
      );
      const gateway = FakeHttp.make((request) => FakeHttp.json({ message: written(request) }, 400));
      const down = MockHttp.make(() => Effect.fail(`cannot connect to ${Redacted.value(url)}`));
      const over = (rpc: MockHttp.MockHttp) =>
        Ens.layer().pipe(
          Layer.provide(alone(Transport.http(url)).pipe(Layer.provide(rpc.layer))),
          Layer.provide(gateway.layer),
          Layer.provide(unbatched),
        );
      const failures = yield* Effect.forEach([over(node), over(down)], (layer) =>
        Effect.forEach(
          [
            Ens.address("a.eth"),
            Ens.name(`0x${"11".repeat(20)}` as never),
            Ens.text("a.eth", "url"),
            Ens.avatar("a.eth"),
          ],
          (effect) => Effect.flip(Effect.provide(effect, layer)),
        ),
      );
      assert.deepStrictEqual(
        failures.flat().map((failure) => failure._tag),
        [
          ...Array.from({ length: 4 }, () => "EnsError"),
          ...Array.from({ length: 4 }, () => "TransportError"),
        ],
      );
      assert.strictEqual(gateway.requests.length, 4);
      for (const said of [...failures.flat(), ...gateway.requests]) {
        assert.notInclude(written(said), MARKER);
        assert.notInclude(written((said as { cause?: unknown }).cause), MARKER);
      }
    }),
  );
});
