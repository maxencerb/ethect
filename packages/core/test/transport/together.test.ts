import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Schedule } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { chain } from "../harness/chains.ts";
import * as MockHttp from "../harness/mockHttp.ts";

const tooMany = "Too many requests";

/** How a server refuses a batch for its rate. */
const refusals = [
  ["one answer for the whole batch", () => MockHttp.json({ message: tooMany }, 429)],
  [
    "an answer for each call",
    (batch: ReadonlyArray<any>) =>
      MockHttp.json(batch.map((request) => MockHttp.error(request, -32005, tooMany))),
  ],
] as const;

/** A server that says its chain, and refuses every other batch. */
const refusing = (refuse: (batch: ReadonlyArray<any>) => Response) => (batch: ReadonlyArray<any>) =>
  batch[0].method === "eth_chainId"
    ? MockHttp.json([MockHttp.result(batch[0], "0x1")])
    : refuse(batch);

/** Two reads and a transaction, started together. The transaction is sent once. */
const three = Effect.andThen(
  // the chain is known, so that the batch holds the three calls alone
  Eth.chainId(),
  Effect.all(
    [
      Effect.result(Eth.blockNumber()),
      Effect.result(Eth.gasPrice()),
      Effect.result(Eth.sendRawTransaction("0x02")),
    ],
    { concurrency: "unbounded" },
  ),
);

const batched = (url: string) => Transport.bare(chain(1).pipe(Transport.http(url, { batch: {} })));

/** Five seconds, in small steps: in one, the time of a call would end before it left. */
const fiveSeconds = Effect.forEach(
  Array.from({ length: 100 }),
  () => TestClock.adjust("50 millis"),
  { discard: true },
);

/** The size of each batch a server received after the question that asks its chain. */
const sizes = (bodies: ReadonlyArray<any>) => {
  assert.deepStrictEqual(
    bodies[0].map((request: any) => request.method),
    ["eth_chainId"],
  );
  return bodies.slice(1).map((batch) => batch.length);
};

describe("the calls that one answer of a server failed", () => {
  it.live.each(refusals)("leave again as one batch, over HTTP: %s", ([, refuse]) =>
    Effect.gen(function* () {
      const bodies: Array<any> = [];
      const server = createServer((request, response) => {
        const chunks: Array<Buffer> = [];
        request.on("data", (chunk) => chunks.push(chunk));
        request.on("end", () => {
          const batch = JSON.parse(Buffer.concat(chunks).toString());
          bodies.push(batch);
          const answer = refusing(refuse)(batch);
          void answer.text().then((text) => response.writeHead(answer.status).end(text));
        });
      });
      yield* Effect.acquireRelease(
        // The address is named: another program may have the same port on `127.0.0.1` alone.
        Effect.callback<void>(
          (resume) => void server.listen(0, "127.0.0.1", () => resume(Effect.void)),
        ),
        () =>
          Effect.sync(() => {
            server.closeAllConnections();
            server.close();
          }),
      );
      const { port } = server.address() as AddressInfo;
      yield* three.pipe(
        Effect.provide(batched(`http://127.0.0.1:${port}`)),
        Effect.provide(FetchHttpClient.layer),
        // Each pause of its own, as a timer of its own rings: a few milliseconds are enough.
        Effect.provideService(Transport.Retries, {
          schedule: Schedule.max([Schedule.exponential("3 millis"), Schedule.recurs(3)]),
        }),
      );
      assert.deepStrictEqual(sizes(bodies), [3, 2, 2, 2]);
    }),
  );

  it.effect.each(refusals)("have one pause, a little random: %s", ([, refuse]) =>
    Effect.gen(function* () {
      const server = MockHttp.make((batch) => Effect.succeed(refusing(refuse)(batch)));
      const running = yield* three.pipe(
        Effect.provide(batched("http://node.test").pipe(Layer.provide(server.layer))),
        Effect.forkChild,
      );
      yield* fiveSeconds;
      yield* Fiber.join(running);
      assert.deepStrictEqual(sizes(server.bodies), [3, 2, 2, 2]);
    }),
  );

  it.effect("go on without one that gives up", () =>
    Effect.gen(function* () {
      const server = MockHttp.make((batch) => Effect.succeed(refusing(refusals[0][1])(batch)));
      const running = yield* Eth.chainId().pipe(
        Effect.andThen(
          Effect.all(
            [
              Effect.timeoutOption(Eth.blockNumber(), "100 millis"),
              Effect.result(Eth.gasPrice()),
              Effect.result(Eth.gasPrice()),
            ],
            { concurrency: "unbounded" },
          ),
        ),
        Effect.provide(batched("http://node.test").pipe(Layer.provide(server.layer))),
        Effect.forkChild,
      );
      yield* fiveSeconds;
      yield* Fiber.join(running);
      assert.deepStrictEqual(sizes(server.bodies), [3, 2, 2, 2]);
    }),
  );
});

describe("a batch that is under way", () => {
  it.effect("is aborted once nobody waits for any of its calls", () =>
    Effect.gen(function* () {
      let aborted = 0;
      const server = MockHttp.make((batch) =>
        batch.some((request: any) => request.method === "eth_chainId")
          ? Effect.succeed(MockHttp.json([MockHttp.result(batch[0], "0x1")]))
          : Effect.onInterrupt(Effect.never, () => Effect.sync(() => void aborted++)),
      );
      yield* Effect.gen(function* () {
        // the chain is known, so that the batch holds the two calls alone
        yield* Eth.chainId();
        const first = yield* Effect.forkChild(Eth.blockNumber());
        const second = yield* Effect.forkChild(Eth.gasPrice());
        yield* TestClock.adjust("1 second");
        assert.deepStrictEqual(sizes(server.bodies), [2]);
        yield* Fiber.interrupt(first);
        yield* TestClock.adjust("1 second");
        assert.strictEqual(aborted, 0);
        yield* Fiber.interrupt(second);
        yield* TestClock.adjust("1 second");
        assert.strictEqual(aborted, 1);
      }).pipe(Effect.provide(batched("http://node.test").pipe(Layer.provide(server.layer))));
    }),
  );
});
