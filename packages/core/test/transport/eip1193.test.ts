import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";
import { Eip1193, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { MockProvider } from "../../src/testing.ts";

const account = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

/** The first `count` payloads of an event, emitted once the stream listens. */
const first = <A, E>(
  provider: MockProvider.MockProvider,
  stream: Stream.Stream<A, E>,
  event: string,
  payloads: ReadonlyArray<unknown>,
) =>
  Effect.gen(function* () {
    const items = yield* stream.pipe(
      Stream.take(payloads.length),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* Effect.repeat(Effect.yieldNow, { until: () => provider.listenerCount(event) > 0 });
    for (const payload of payloads) provider.emit(event, payload);
    return yield* Fiber.join(items);
  });

describe("Eip1193 events", () => {
  it.effect("accountsChanged decodes addresses", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([]);
      const changes = yield* first(provider, Eip1193.accountsChanged(provider), "accountsChanged", [
        [account],
        [],
      ]);
      assert.deepStrictEqual(changes, [[account.toLowerCase()], []] as never);
    }),
  );

  it.effect("chainChanged and connect decode the chain id", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([]);
      assert.deepStrictEqual(
        yield* first(provider, Eip1193.chainChanged(provider), "chainChanged", ["0x1", "0xa"]),
        [1, 10],
      );
      assert.deepStrictEqual(
        yield* first(provider, Eip1193.connect(provider), "connect", [{ chainId: "0x2105" }]),
        [8453],
      );
    }),
  );

  it.effect("disconnect carries the provider's error", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([]);
      const [error] = yield* first(provider, Eip1193.disconnect(provider), "disconnect", [
        { code: 4900, message: "Disconnected" },
      ]);
      assert.strictEqual(error!.reason._tag, "Disconnected");
    }),
  );

  it.effect("a payload of the wrong shape fails the stream", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([]);
      const error = yield* Effect.flip(
        first(provider, Eip1193.chainChanged(provider), "chainChanged", ["mainnet"]),
      );
      assert.strictEqual(error._tag, "CodecError");
    }),
  );

  it.effect.each([
    { fault: "has no events", on: undefined },
    {
      fault: "refuses listeners",
      on: () => {
        throw new Error("events unsupported");
      },
    },
  ])("fails, as a value, on a provider that $fault", ({ on }) =>
    Effect.gen(function* () {
      const provider = {
        request: () => Promise.resolve(null),
        on,
        removeListener: () => {},
      } as Eip1193.Provider;
      const error = yield* Effect.flip(Stream.runDrain(Eip1193.accountsChanged(provider)));
      assert.isTrue(error._tag === "TransportError" && error.reason._tag === "Unreachable");
      // calls still work over it; subscriptions fail rather than wait for items that cannot come
      const subscription = yield* Effect.flip(Stream.runDrain(Eth.subscribe.newHeads())).pipe(
        Effect.provide(Transport.eip1193(provider)),
      );
      assert.strictEqual(subscription._tag, "TransportError");
    }),
  );

  it.effect("stops listening when the stream ends", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([]);
      yield* first(provider, Eip1193.chainChanged(provider), "chainChanged", ["0x1"]);
      assert.strictEqual(provider.listenerCount("chainChanged"), 0);
    }),
  );
});

describe("Transport.eip1193", () => {
  it.effect("passes the method and params to the provider as they are on the wire", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        MockProvider.handler(Eth.blockNumber, () => Effect.succeed(7n)),
      ]);
      assert.strictEqual(
        yield* Eth.blockNumber().pipe(Effect.provide(Transport.eip1193(provider))),
        7n,
      );
      assert.deepStrictEqual(provider.requests, [{ method: "eth_blockNumber", params: [] }]);
    }),
  );

  it.effect("keeps the message a wallet rejects with as an Error", () =>
    Effect.gen(function* () {
      const provider: Eip1193.Provider = {
        request: () =>
          Promise.reject(Object.assign(new Error("User rejected the request."), { code: 4001 })),
        on: () => {},
        removeListener: () => {},
      };
      const error = yield* Effect.flip(Eth.blockNumber()).pipe(
        Effect.provide(Transport.eip1193(provider)),
      );
      assert.deepInclude(error, { _tag: "RpcError", message: "User rejected the request." });
    }),
  );

  it.effect("a rejection that is not a JSON-RPC error is a MalformedResponse", () =>
    Effect.gen(function* () {
      const provider: Eip1193.Provider = {
        request: () => Promise.reject(new Error("wallet crashed")),
        on: () => {},
        removeListener: () => {},
      };
      const error = yield* Effect.flip(Eth.blockNumber()).pipe(
        Effect.provide(Transport.eip1193(provider)),
      );
      assert.isTrue(error._tag === "TransportError" && error.reason._tag === "MalformedResponse");
    }),
  );

  it.effect("streams the subscription items the provider emits as messages", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        {
          method: "eth_subscribe",
          respond: () => Effect.succeed("0xsub"),
        },
        { method: "eth_unsubscribe", respond: () => Effect.succeed(true) },
      ]);
      const message = (subscription: string, result: unknown) =>
        provider.emit("message", { type: "eth_subscription", data: { subscription, result } });
      const hash = `0x${"11".repeat(32)}`;
      yield* Effect.gen(function* () {
        const hashes = yield* Eth.subscribe
          .newPendingTransactions()
          .pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);
        yield* Effect.repeat(Effect.yieldNow, { until: () => provider.requests.length === 1 });
        message("0xother", `0x${"22".repeat(32)}`);
        provider.emit("message", { type: "something_else", data: {} });
        message("0xsub", hash);
        assert.deepStrictEqual(yield* Fiber.join(hashes), [hash]);
        yield* Effect.repeat(Effect.yieldNow, { until: () => provider.requests.length === 2 });
      }).pipe(Effect.provide(Transport.eip1193(provider)));
      assert.deepStrictEqual(provider.requests, [
        { method: "eth_subscribe", params: ["newPendingTransactions"] },
        { method: "eth_unsubscribe", params: ["0xsub"] },
      ]);
    }),
  );
});
