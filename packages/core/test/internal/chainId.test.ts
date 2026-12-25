import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Transport, TransportError } from "../../src/index.ts";
import { register } from "../../src/internal/chain.ts";
import { chain } from "../harness/chains.ts";

/** A transport that answers `eth_chainId` with what `answer` gives, and counts the requests. */
const counting = (answer: Effect.Effect<unknown, Transport.Error>) => {
  const requests: Array<string> = [];
  const transport = Transport.Transport.of({
    request: (method) => Effect.suspend(() => (requests.push(method), answer)),
  });
  return { requests, transport, run: Effect.provideService(Transport.Transport, transport) };
};

const down = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node is down",
});

describe("the chain id of a transport", () => {
  it.effect("is asked once, however many times and by however many it is read", () =>
    Effect.gen(function* () {
      const { requests, run } = counting(Effect.succeed("0x2105"));
      const together = yield* run(
        Effect.all([Transport.chainId, Transport.chainId, Transport.chainId], {
          concurrency: "unbounded",
        }),
      );
      assert.deepStrictEqual(together, [8453, 8453, 8453]);
      assert.strictEqual(yield* run(Transport.chainId), 8453);
      assert.deepStrictEqual(requests, ["eth_chainId"]);
    }),
  );

  it.effect("is each transport's own", () =>
    Effect.gen(function* () {
      const mainnet = counting(Effect.succeed("0x1"));
      const base = counting(Effect.succeed("0x2105"));
      assert.strictEqual(yield* mainnet.run(Transport.chainId), 1);
      assert.strictEqual(yield* base.run(Transport.chainId), 8453);
      assert.strictEqual(yield* mainnet.run(Transport.chainId), 1);
      assert.deepStrictEqual([mainnet.requests.length, base.requests.length], [1, 1]);
    }),
  );

  it.effect("is not asked of a transport whose chain was said", () =>
    Effect.gen(function* () {
      const { requests, transport, run } = counting(Effect.succeed("0x1"));
      register(transport, chain(8453));
      assert.strictEqual(yield* run(Transport.chainId), 8453);
      assert.deepStrictEqual(requests, []);
    }),
  );

  it.effect("is asked again after a failure, which is not kept", () =>
    Effect.gen(function* () {
      let up = false;
      const { requests, run } = counting(
        Effect.suspend(() => (up ? Effect.succeed("0x1") : Effect.fail(down))),
      );
      assert.strictEqual(yield* run(Effect.flip(Transport.chainId)), down);
      up = true;
      assert.strictEqual(yield* run(Transport.chainId), 1);
      assert.strictEqual(requests.length, 2);
    }),
  );

  it.effect("is asked again when the one who asked was cut, and never hears it", () =>
    Effect.gen(function* () {
      let isCut = true;
      const { requests, run } = counting(
        Effect.suspend(() => (isCut ? Effect.never : Effect.succeed("0x1"))),
      );
      yield* Effect.forkChild(run(Transport.chainId), { startImmediately: true });
      isCut = false;
      yield* TestClock.adjust("5 seconds");
      assert.strictEqual(yield* run(Transport.chainId), 1);
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(yield* run(Transport.chainId), 1);
      assert.lengthOf(requests, 2);
    }),
  );

  it.effect("is still answered to the others when the first to ask gives up", () =>
    Effect.gen(function* () {
      const asked = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<string>();
      const { requests, run } = counting(
        Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(answer)),
      );
      const first = yield* Effect.forkChild(run(Transport.chainId));
      yield* Deferred.await(asked);
      const second = yield* Effect.forkChild(run(Transport.chainId));
      yield* Fiber.interrupt(first);
      yield* Deferred.succeed(answer, "0xa");
      assert.strictEqual(yield* Fiber.join(second), 10);
      assert.strictEqual(requests.length, 1);
    }),
  );

  it.effect("fails as a transport does when the answer is not a chain id", () =>
    Effect.gen(function* () {
      const { run } = counting(Effect.succeed("mainnet"));
      const error = yield* run(Effect.flip(Transport.chainId));
      assert.isTrue(error._tag === "TransportError" && error.reason._tag === "MalformedResponse");
      assert.include(error.message, "eth_chainId");
    }),
  );
});
