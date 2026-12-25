import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Result, Schedule } from "effect";
import { HttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { keccak256 } from "viem";
import { Transport, Tx } from "../../../src/index.ts";
import * as MockHttp from "../../harness/mockHttp.ts";
import * as MockPool from "../../harness/mockPool.ts";
import { alone } from "../../harness/transports.ts";
import { Alice, bob, pay } from "./kit.ts";

// The `HttpClient` of a program may ask again by itself. The transport sees the last answer alone,
// and a server that is over its rate says nothing of the bytes it was given before.

const SEND = "eth_sendRawTransaction";
const fields = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };

/**
 * A node behind a server that is over its rate. When `isTaken`, the server lets the first bytes
 * through, and loses the answer.
 */
const behind = (isTaken: boolean) => {
  const node = MockPool.make();
  let isOpen = isTaken;
  const server = MockHttp.make((body) =>
    Effect.gen(function* () {
      const one = Array.isArray(body) ? body[0] : body;
      const isSend = one.method === SEND;
      if (isSend && !isOpen) return new Response("slow down", { status: 429 });
      const { request } = yield* Transport.Transport;
      const answer = MockHttp.result(one, yield* request(one.method, one.params));
      if (!isSend) return MockHttp.json(body === one ? answer : [answer]);
      isOpen = false;
      return new Response("bad gateway", { status: 502 });
    }).pipe(node.provide),
  );
  return { node, server };
};

/** What a payment comes to over that server, with a client that asks once more, or not. */
const paid = (server: MockHttp.MockHttp, times: number, options?: Transport.HttpOptions) =>
  Effect.gen(function* () {
    const http = Layer.effect(HttpClient.HttpClient)(
      Effect.map(
        HttpClient.HttpClient,
        HttpClient.retryTransient({ times, schedule: Schedule.spaced("100 millis") }),
      ),
    ).pipe(Layer.provide(server.layer));
    const sending = yield* Effect.forkChild(
      Effect.result(Tx.submit(pay(bob.address, 1n), { fields })).pipe(
        Effect.provide(Alice),
        Effect.provide(
          alone(Transport.http("https://node.test", options)).pipe(Layer.provide(http)),
        ),
      ),
    );
    for (let i = 0; i < 400 && sending.pollUnsafe() === undefined; i++) {
      yield* TestClock.adjust("500 millis");
    }
    return yield* Fiber.join(sending);
  });

describe("a client that sends a payment again by itself", () => {
  it.effect.each([
    ["alone", {}],
    ["in a batch", { batch: {} }],
  ] as const)("does not have it said unsent, when the node took the first one: %s", ([, options]) =>
    Effect.gen(function* () {
      const { node, server } = behind(true);
      const ended = yield* paid(server, 1, options);
      // it has a hash to wait for: nothing is signed in its place
      assert(Result.isSuccess(ended));
      assert.deepStrictEqual((ended.success as Tx.Transactions).hashes, [
        keccak256(node.sends[0]!),
      ]);
    }),
  );

  it.effect("says so of what is sent once, and refused at the door", () =>
    Effect.gen(function* () {
      const { server } = behind(false);
      const ended = yield* paid(server, 0);
      assert(Result.isFailure(ended));
      assert.isTrue(Tx.isUnsent(ended.failure));
    }),
  );

  it.effect.each([
    ["eth_sendTransaction", "Unreachable"],
    ["eth_getBalance", "HttpStatus"],
  ] as const)("fails with what the last try said, or that a node may have it: %s", (it) =>
    Effect.gen(function* () {
      const [method, reason] = it;
      const server = MockHttp.make(() =>
        Effect.succeed(new Response("slow down", { status: 429 })),
      );
      const http = Layer.effect(HttpClient.HttpClient)(
        Effect.map(HttpClient.HttpClient, HttpClient.retryTransient({ times: 2 })),
      ).pipe(Layer.provide(server.layer));
      const error = yield* Transport.Transport.use(({ request }) => request(method, [])).pipe(
        Effect.flip,
        Effect.provide(alone(Transport.http("https://node.test")).pipe(Layer.provide(http))),
      );
      const last = "node.test answered with HTTP status 429: slow down";
      assert.strictEqual((error as Transport.Error).reason._tag, reason);
      assert.strictEqual(
        error.message,
        reason === "HttpStatus"
          ? last
          : `The HttpClient sent ${method} 3 times to node.test, which may have it. The last answer: ${last}`,
      );
      assert.lengthOf(server.bodies, 3);
    }),
  );
});
