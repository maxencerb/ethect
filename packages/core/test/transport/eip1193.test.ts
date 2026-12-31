import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Logger, Option, PubSub, References, Stream } from "effect";
import { inspect } from "node:util";
import { Address, Eip1193, Erc20, type Hex, Transport } from "../../src/index.ts";
import { Eth, Wallet } from "../../src/rpc.ts";
import { encodeFunctionResult, multicall3Abi } from "viem";
import { MockProvider } from "../../src/testing.ts";
import { dateSet } from "../harness/dateSet.ts";
import { chain } from "../harness/chains.ts";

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
        Effect.provide(Eip1193.layer(provider)),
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

describe("Eip1193.layer", () => {
  it.effect(
    "gives the reader too: a contract is read through the wallet, with no other layer",
    () =>
      Effect.gen(function* () {
        const token = `0x${"11".repeat(20)}` as Address.Address;
        const provider = MockProvider.make([
          MockProvider.handler(Eth.chainId, () => Effect.succeed(1)),
          MockProvider.handler(Eth.call, () => Effect.succeed(`0x${"0".repeat(63)}7` as Hex.Hex)),
        ]);
        const read = Erc20(token).balanceOf(`0x${"22".repeat(20)}` as Address.Address);
        assert.strictEqual(yield* read.pipe(Effect.provide(Eip1193.layer(provider))), 7n);
        // one read alone is an eth_call to the token itself
        const calls = provider.requests
          .filter(({ method }) => method === "eth_call")
          .map(({ params }) => (params as ReadonlyArray<{ readonly to: string }>)[0]?.to);
        assert.deepStrictEqual(calls, [token]);
      }),
  );

  it.effect(
    "gives the reader that batches: two reads run together are one call to Multicall3",
    () =>
      Effect.gen(function* () {
        const token = `0x${"11".repeat(20)}` as Address.Address;
        const provider = MockProvider.make([
          MockProvider.handler(Eth.chainId, () => Effect.succeed(1)),
          // the answer of `aggregate3` for two calls, each giving 7
          MockProvider.handler(Eth.call, () =>
            Effect.succeed(
              encodeFunctionResult({
                abi: multicall3Abi,
                functionName: "aggregate3",
                result: [1, 2].map(() => ({
                  success: true,
                  returnData: `0x${"0".repeat(63)}7` as Hex.Hex,
                })),
              }) as Hex.Hex,
            ),
          ),
        ]);
        const read = (holder: string) =>
          Erc20(token).balanceOf(`0x${holder.repeat(20)}` as Address.Address);
        const balances = yield* Effect.all([read("22"), read("33")], {
          concurrency: "unbounded",
        }).pipe(Effect.provide(Eip1193.layer(provider)));
        assert.deepStrictEqual(balances, [7n, 7n]);
        const calls = provider.requests
          .filter(({ method }) => method === "eth_call")
          .map(({ params }) => (params as ReadonlyArray<{ readonly to: string }>)[0]?.to);
        assert.deepStrictEqual(
          calls.map((to) => to?.toLowerCase()),
          ["0xca11bde05977b3631167028862be2a173976ca11"],
        );
      }),
  );

  it.effect("passes the method and params to the provider as they are on the wire", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        MockProvider.handler(Eth.blockNumber, () => Effect.succeed(7n)),
      ]);
      assert.strictEqual(
        yield* Eth.blockNumber().pipe(Effect.provide(Eip1193.layer(provider))),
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
        Effect.provide(Eip1193.layer(provider)),
      );
      assert.deepInclude(error, { _tag: "RpcError", message: "User rejected the request." });
    }),
  );

  it.effect("a rejection that no text can be made of is an answer that cannot be read", () =>
    Effect.gen(function* () {
      const boom = () => {
        throw new Error("boom");
      };
      for (const rejection of [
        { toJSON: boom, toString: boom },
        Object.create(null, { toJSON: { value: boom } }),
      ]) {
        const provider: Eip1193.Provider = {
          request: () => Promise.reject(rejection),
          on: () => {},
          removeListener: () => {},
        };
        const error = yield* Effect.flip(Eth.blockNumber()).pipe(
          Effect.provide(Eip1193.layer(provider)),
        );
        assert.isTrue(error._tag === "TransportError" && error.reason._tag === "MalformedResponse");
      }
    }),
  );

  it.effect("a rejection that throws while it is read is an internal error, and no defect", () =>
    Effect.gen(function* () {
      const boom = () => {
        throw new Error("boom");
      };
      const wire = { code: -32603, message: "Internal error" };
      for (const rejection of [
        Object.defineProperty({ ...wire }, "code", { get: boom }),
        { ...wire, data: Object.defineProperty({}, "originalError", { get: boom }) },
      ]) {
        const provider: Eip1193.Provider = {
          request: () => Promise.reject(rejection),
          on: () => {},
          removeListener: () => {},
        };
        const error = yield* Effect.flip(Eth.blockNumber()).pipe(
          Effect.provide(Eip1193.layer(provider)),
        );
        assert.isTrue(error._tag === "RpcError" && error.reason._tag === "InternalError");
      }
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
        Effect.provide(Eip1193.layer(provider)),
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
      }).pipe(Effect.provide(Eip1193.layer(provider)));
      assert.deepStrictEqual(provider.requests, [
        { method: "eth_subscribe", params: ["newPendingTransactions"] },
        { method: "eth_unsubscribe", params: ["0xsub"] },
      ]);
    }),
  );

  it.effect("gives each of several subscriptions its own items, and those of nobody to none", () =>
    Effect.gen(function* () {
      let ids = 0;
      const provider = MockProvider.make([
        { method: "eth_subscribe", respond: () => Effect.sync(() => `0x${++ids}`) },
        { method: "eth_unsubscribe", respond: () => Effect.succeed(true) },
      ]);
      const push = (subscription: string, result: string) =>
        provider.emit("message", { type: "eth_subscription", data: { subscription, result } });
      yield* Effect.gen(function* () {
        const { opened } = yield* Transport.Subscriptions;
        const reading = Effect.fnUntraced(function* () {
          const items: Array<unknown> = [];
          const id = yield* Deferred.make<string>();
          const fiber = yield* opened(["newHeads"]).pipe(
            Stream.switchMap((one) =>
              Stream.concat(
                Stream.drain(Stream.fromEffect(Deferred.succeed(id, one.id))),
                one.items,
              ),
            ),
            Stream.runForEach((item) => Effect.sync(() => items.push(item))),
            Effect.forkChild,
          );
          return { id: yield* Deferred.await(id), items, fiber };
        });
        const first = yield* reading();
        const second = yield* reading();
        push(first.id, "a");
        push(second.id, "b");
        push("0xother", "c");
        push(first.id, "d");
        yield* Effect.repeat(Effect.yieldNow, {
          until: () => first.items.length === 2 && second.items.length === 1,
        });
        // one goes: the other still hears
        yield* Fiber.interrupt(first.fiber);
        push(first.id, "e");
        push(second.id, "f");
        yield* Effect.repeat(Effect.yieldNow, { until: () => second.items.length === 2 });
        assert.deepStrictEqual(first.items, ["a", "d"]);
        assert.deepStrictEqual(second.items, ["b", "f"]);
      }).pipe(Effect.provide(Eip1193.bare(provider)));
    }),
  );

  it.effect("ends the items of a subscription with it, and gives none that waited", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        { method: "eth_subscribe", respond: () => Effect.succeed("0x1") },
        { method: "eth_unsubscribe", respond: () => Effect.succeed(true) },
      ]);
      const after = (pusher: Transport.Subscriptions["Service"]) =>
        Effect.gen(function* () {
          const held = yield* Effect.scoped(
            Effect.gen(function* () {
              const pull = yield* Stream.toPull(pusher.opened(["newHeads"]));
              const [one] = yield* pull;
              provider.emit("message", {
                type: "eth_subscription",
                data: { subscription: "0x1", result: "a" },
              });
              return one;
            }),
          );
          return yield* Effect.exit(Stream.runCollect(held.items));
        });
      const exit = yield* Effect.flatMap(Transport.Subscriptions, after).pipe(
        Effect.provide(Eip1193.bare(provider)),
      );
      // the same as over a PubSub, which a transport of one's own gives
      const other = yield* Effect.scoped(
        Effect.gen(function* () {
          const items = yield* PubSub.unbounded<Transport.PushedItem>();
          const scope = yield* Effect.scope;
          const request = () => Effect.succeed("0x1");
          return yield* after(Transport.subscriptionsOver({ request, items, scope }));
        }),
      );
      assert.deepStrictEqual(exit, Exit.succeed([]));
      assert.deepStrictEqual(other, exit);
    }),
  );

  // Listening is what a provider can lose: Rainbow's hears nothing more after its last listener.
  it.effect("listens once something subscribes: a request adds no listener", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        MockProvider.handler(Eth.blockNumber, () => Effect.succeed(7n)),
        { method: "eth_subscribe", respond: () => Effect.succeed("0xsub") },
        { method: "eth_unsubscribe", respond: () => Effect.succeed(true) },
      ]);
      yield* Effect.gen(function* () {
        yield* Eth.blockNumber();
        assert.strictEqual(provider.listenerCount("message"), 0);
        for (const _ of [1, 2]) {
          yield* Stream.runDrain(Eth.subscribe.newPendingTransactions()).pipe(Effect.forkScoped);
        }
        yield* Effect.repeat(Effect.yieldNow, { until: () => provider.requests.length === 3 });
        // one for them all
        assert.strictEqual(provider.listenerCount("message"), 1);
      }).pipe(Effect.scoped, Effect.provide(Eip1193.layer(provider)));
      assert.strictEqual(provider.listenerCount("message"), 0);
    }),
  );
});

describe("Transport.eip1193", () => {
  it.effect("is the wallet as the transport of a chain: checked against it, and it pushes", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        MockProvider.handler(Eth.chainId, () => Effect.succeed(8453)),
        MockProvider.handler(Eth.blockNumber, () => Effect.succeed(7n)),
      ]);
      const canPush = Effect.map(Effect.serviceOption(Transport.Subscriptions), Option.isSome);
      const [height, pushes, chainId] = yield* Effect.all([
        Eth.blockNumber(),
        canPush,
        Transport.chainId,
      ]).pipe(Effect.provide(Transport.layer(chain(8453).pipe(Transport.eip1193(provider)))));
      assert.deepStrictEqual([height, pushes, chainId], [7n, true, 8453]);
      // asked its chain beside every request, and not for the chain it was given for
      assert.deepStrictEqual(provider.requests.map(({ method }) => method).toSorted(), [
        "eth_blockNumber",
        "eth_chainId",
      ]);
    }),
  );

  it.effect("refuses a wallet that is on another chain than the one it was given for", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        MockProvider.handler(Eth.chainId, () => Effect.succeed(1)),
      ]);
      const error = yield* Eth.blockNumber().pipe(
        Effect.provide(Transport.layer(chain(8453).pipe(Transport.eip1193(provider)))),
        Effect.flip,
      );
      assert.strictEqual(error._tag, "TransportError");
      assert.strictEqual(
        error.message,
        "The transport eip1193 given for Chain 8453 (chain 8453) is on chain 1",
      );
    }),
  );
});

/** What a program logs, at every level, with the annotations of each log. */
const logged = () => {
  const logs: Array<{
    readonly level: string;
    readonly message: unknown;
    readonly annotations: Readonly<Record<string, unknown>>;
  }> = [];
  const logger = Logger.make<unknown, void>(({ logLevel, message, fiber }) => {
    logs.push({
      level: logLevel,
      message: Array.isArray(message) ? message.join(" ") : message,
      annotations: fiber.getRef(References.CurrentLogAnnotations),
    });
  });
  return { logs, provide: Effect.provide(Logger.layer([logger])) };
};

const debug = Effect.provideService(References.MinimumLogLevel, "Debug");

describe("Eip1193.layer: what it logs", () => {
  // Requests to a wallet never show in the Network tab of a browser: the log is where they do.
  it.effect("each request at the Debug level: its method, its time, and that it was answered", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        { method: "wallet_getCallsStatus", respond: () => Effect.succeed({ status: 100 }) },
      ]);
      const { logs, provide } = logged();
      yield* Effect.ignore(Wallet.getCallsStatus("0xfeed")).pipe(
        Effect.provide(Eip1193.layer(provider)),
        debug,
        provide,
      );
      assert.strictEqual(logs.length, 1);
      const [log] = logs;
      assert.deepInclude(log, { level: "Debug", message: "wallet_getCallsStatus" });
      const { ms, ...said } = log!.annotations;
      assert.isAtLeast(ms as number, 0);
      assert.deepStrictEqual(said, { outcome: "answered" });
    }),
  );

  it.effect("the time that went by, when the date is set back meanwhile", () =>
    Effect.gen(function* () {
      const date = yield* dateSet;
      const provider = MockProvider.make([
        {
          method: "wallet_getCallsStatus",
          respond: () => Effect.as(date.by(-3_600_000), { status: 100 }),
        },
      ]);
      const { logs, provide } = logged();
      yield* Effect.ignore(Wallet.getCallsStatus("0xfeed")).pipe(
        Effect.provide(Eip1193.layer(provider)),
        debug,
        provide,
        date.provide,
      );
      assert.strictEqual(logs[0]!.annotations["ms"], 0);
    }),
  );

  it.effect("a refusal, by its reason and its code", () =>
    Effect.gen(function* () {
      const provider: Eip1193.Provider = {
        request: () =>
          Promise.reject({ code: 4100, message: "Unauthorized", data: { why: "locked" } }),
        on: () => {},
        removeListener: () => {},
      };
      const { logs, provide } = logged();
      const error = yield* Effect.flip(Wallet.accounts()).pipe(
        Effect.provide(Eip1193.layer(provider)),
        debug,
        provide,
      );
      assert.strictEqual(error._tag, "RpcError");
      assert.deepInclude(logs[0], { level: "Debug", message: "eth_accounts" });
      const { ms: _ms, ...said } = logs[0]!.annotations;
      assert.deepStrictEqual(said, { outcome: "refused", reason: "Unauthorized", code: 4100 });
    }),
  );

  it.effect("nothing of what was sent, nor of what came: a URL, a message, a signature", () =>
    Effect.gen(function* () {
      const mark = "a-key-of-a-provider";
      const message: Hex.Hex = `0x${Buffer.from(mark).toString("hex")}`;
      const { logs, provide } = logged();
      for (const respond of [
        () => Promise.resolve(message),
        () => Promise.reject({ code: -32603, message: mark, data: { url: mark } }),
        () => Promise.reject(new Error(mark)),
      ]) {
        const provider = { request: respond, on: () => {}, removeListener: () => {} };
        yield* Effect.all([
          Effect.exit(
            Wallet.addEthereumChain({
              chainId: 7,
              chainName: "Seven",
              nativeCurrency: { name: "Seven", symbol: "SVN", decimals: 18 },
              rpcUrls: [`https://node.test/v2/${mark}`],
            }),
          ),
          Effect.exit(Wallet.personalSign(message, Address.makeUnsafe(account))),
        ]).pipe(Effect.provide(Eip1193.layer(provider)), debug, provide);
      }
      assert.lengthOf(logs, 6);
      const written = inspect(logs, { depth: Infinity, showHidden: true });
      assert.notInclude(written, mark);
      assert.notInclude(written, message.slice(2));
    }),
  );

  it.effect("a request given up before the answer", () =>
    Effect.gen(function* () {
      let asked = false;
      const provider: Eip1193.Provider = {
        // a locked wallet: it waits for a password nobody types
        request: () => ((asked = true), new Promise(() => {})),
        on: () => {},
        removeListener: () => {},
      };
      const { logs, provide } = logged();
      yield* Effect.gen(function* () {
        const request = yield* Effect.forkChild(Wallet.accounts());
        yield* Effect.repeat(Effect.yieldNow, { until: () => asked });
        yield* Fiber.interrupt(request);
      }).pipe(Effect.provide(Eip1193.layer(provider)), debug, provide);
      assert.deepInclude(logs[0], { level: "Debug", message: "eth_accounts" });
      assert.strictEqual(logs[0]!.annotations["outcome"], "interrupted");
    }),
  );

  it.effect("nothing at the default level", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        MockProvider.handler(Eth.blockNumber, () => Effect.succeed(7n)),
      ]);
      const { logs, provide } = logged();
      yield* Eth.blockNumber().pipe(Effect.provide(Eip1193.layer(provider)), provide);
      assert.deepStrictEqual(logs, []);
    }),
  );
});
