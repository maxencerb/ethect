/**
 * What the library is given in secret comes out nowhere. Every service that asks a server is asked,
 * the server repeats all it was sent, in every way a server fails, and everything the program
 * writes is read: the failure in each of its forms, the logs of every level, the spans, the metrics.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Redacted, Schedule, Schema, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";
import { anvil } from "../src/chains.ts";
import { Bundler, Paymaster } from "../src/erc4337.ts";
import { type Address, Blob, CodecError, Err, type Hash, Transport } from "../src/index.ts";
import { Eth } from "../src/rpc.ts";
import { SafeQueue } from "../src/safe.ts";
import { operation } from "./erc4337/operations.ts";
import {
  each,
  everything,
  type Saying,
  type Seen,
  servers,
  sockets,
  whole,
} from "./harness/repeating.ts";
import { alone } from "./harness/transports.ts";

// Every secret starts so: one that was cut in two is found by its first half.
const MARK = "m4rk";
const user = "m4rk-us3r";
const password = "m4rk p4ss/w0rd";
const inHex = "0xfeedc0de5ec2e7";
const basic = Buffer.from(`${user}:${password}`).toString("base64");

/** What came out with a secret in it: where, and the start of what follows. */
const leaks = (seen: Seen) =>
  seen.flatMap(([where, text]) => {
    const at = [MARK, basic, inHex]
      .map((secret) => text.indexOf(secret))
      .filter((index) => index >= 0);
    return at.length === 0
      ? []
      : [`${where}: ${text.slice(Math.max(0, Math.min(...at) - 20), Math.min(...at) + 40)}`];
  });

const credentials = `${user}:${encodeURIComponent(password)}`;
const pathAndQuery = [
  `/v2/m4rk-p4th-k3y/${encodeURIComponent("m4rk p4th é")}/x`,
  `?apikey=m4rk-qu3ry-k3y&token=${encodeURIComponent("m4rk/qu3ry+t0k3n==")}&m4rk-b4re-k3y`,
].join("");
/** A URL with a key everywhere a provider may put one. */
const secretUrl = (scheme: string) =>
  Redacted.make(`${scheme}://${credentials}@m4rk-h0st-k3y.example.com:8545${pathAndQuery}`);
/** The same, by a program that does not know better: its host is public. */
const plainUrl = (scheme: string) => `${scheme}://${credentials}@node.example.com${pathAndQuery}`;

const headers = {
  "X-Api-Key": Redacted.make("m4rk-h34d3r-k3y"),
  Authorization: Redacted.make("Bearer m4rk/b34r3r+k3y=="),
  "X-Token": Redacted.make(inHex),
};

/** The client of a program that has every request carry more than what the library is given. */
const carrying = (client: Layer.Layer<HttpClient.HttpClient>) =>
  Layer.effect(HttpClient.HttpClient)(
    Effect.map(
      HttpClient.HttpClient,
      HttpClient.mapRequest(HttpClientRequest.setHeader("X-Api-Key", "m4rk-cl13nt-k3y")),
    ),
  ).pipe(
    Layer.provideMerge(client),
    Layer.provideMerge(
      Layer.succeed(FetchHttpClient.RequestInit)({
        headers: { Cookie: "theme=dark; id=m4rk-c00k13; lang=en" },
      }),
    ),
  );

/** What the failures of a call are sent with. */
const sent = Schema.Union([Transport.Error, Err.schema(CodecError.CodecError)]);

/** Runs an effect that may wait, and lets go what it waits for. */
const patiently = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect);
    yield* TestClock.adjust("5 minutes");
    return yield* Fiber.join(fiber);
  });

type Asking = Effect.Effect<unknown, unknown, HttpClient.HttpClient>;
/** What asks the server at a URL. */
type Services = (url: Transport.Url) => Readonly<Record<string, Asking>>;

const hash = `0x${"7a".repeat(32)}` as Hash.Hash;
const safe = `0x${"5a".repeat(20)}` as Address.Address;
const paid = {
  operation,
  entryPoint: { version: "0.7", address: operation.sender },
  chainId: anvil.id,
} as const;

const chainId = Eth.chainId();
const waiting = SafeQueue.SafeQueue.use((queue) => queue.waiting({ safe, chainId: 1 }));

const services: Services = (url) => {
  const http = Transport.http(url, { headers });
  const { transport } = anvil.pipe(http);
  return {
    "Transport.http": chainId.pipe(Effect.provide(transport)),
    // the user and the password of the URL are the header here
    "Transport.http, with no header": chainId.pipe(Effect.provide(alone(Transport.http(url)))),
    "Transport.http, in a batch": chainId.pipe(
      Effect.provide(alone(Transport.http(url, { headers, batch: {} }))),
    ),
    "Transport.fallback": chainId.pipe(
      Effect.provide(alone(Transport.fallback([http, Transport.http(url)]))),
    ),
    "Transport.measured": chainId.pipe(
      Effect.provide(Transport.layer(anvil.pipe(http, Transport.measured))),
    ),
    "Bundler.layer": Bundler.Bundler.use(({ fees }) => fees).pipe(
      Effect.provide(Bundler.layer(anvil.pipe(http)).pipe(Layer.provideMerge(transport))),
    ),
    "Paymaster.layer": Paymaster.Paymaster.use(({ stub }) => stub(paid)).pipe(
      Effect.provide(Paymaster.layer(anvil.pipe(http))),
    ),
    "SafeQueue.at": waiting.pipe(Effect.provide(SafeQueue.at(url, { headers }))),
    "Blob.beacon": Blob.Source.use(({ blobs }) =>
      blobs({ transaction: hash, blockTimestamp: 1_800_000_000n, hashes: [hash] }),
    ).pipe(Effect.provide(Blob.beacon(url))),
  };
};

const hosted = SafeQueue.hosted({ apiKey: Redacted.make("m4rk/4p1+k3y==") });

const kinds: ReadonlyArray<readonly [string, Saying, Readonly<Record<string, Asking>>]> = [
  ["a secret URL", each, services(secretUrl("https"))],
  // a key of a plain URL said alone is a word like another: see `Transport.http`
  ["a plain URL", whole, services(plainUrl("https"))],
  ["an API key", each, { "SafeQueue.hosted": waiting.pipe(Effect.provide(hosted)) }],
];

describe.each(kinds)("a server that repeats all it was sent, at %s", (_, saying, asked) => {
  it.effect.each(Object.entries(asked))("is repeated nowhere by %s", ([, asking]) =>
    Effect.gen(function* () {
      for (const [server, client] of servers(saying)) {
        const { exit, seen } = yield* patiently(
          everything(asking.pipe(Effect.provide(carrying(client))), sent),
        );
        assert.strictEqual(exit._tag, "Failure", server);
        assert.deepStrictEqual(leaks(seen).slice(0, 3), [], server);
      }
    }),
  );
});

describe("a node that repeats the URL of its socket", () => {
  it.effect.each([
    ["a secret URL", each, secretUrl("wss")],
    ["a plain URL", whole, plainUrl("wss")],
  ] as const)("is repeated nowhere, at %s", ([, saying, url]) =>
    Effect.gen(function* () {
      const transport = alone(
        Transport.webSocket(url, { reconnect: Schedule.recurs(0), keepAlive: false }),
      );
      for (const [socket, open] of sockets(saying)) {
        const { exit, seen } = yield* patiently(
          everything(
            Effect.andThen(chainId, Stream.runHead(Eth.subscribe.newHeads())).pipe(
              Effect.provide(transport),
              Effect.provideService(Socket.WebSocketConstructor, open),
            ),
            sent,
          ),
        );
        assert.strictEqual(exit._tag, "Failure", socket);
        assert.deepStrictEqual(leaks(seen).slice(0, 3), [], socket);
      }
    }),
  );
});
