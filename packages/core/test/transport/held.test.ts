import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Fiber, Layer, Option, PubSub, Stream } from "effect";
import { TestClock } from "effect/testing";
import { RpcError, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { chain } from "../harness/chains.ts";
import * as MockSocket from "../harness/mockSocket.ts";
import { alone } from "../harness/transports.ts";

const header = (number: number) => ({
  hash: null,
  parentHash: `0x${"00".repeat(32)}`,
  sha3Uncles: `0x${"00".repeat(32)}`,
  miner: `0x${"00".repeat(20)}`,
  stateRoot: `0x${"00".repeat(32)}`,
  transactionsRoot: `0x${"00".repeat(32)}`,
  receiptsRoot: `0x${"00".repeat(32)}`,
  logsBloom: null,
  number: `0x${number.toString(16)}`,
  gasLimit: "0x0",
  gasUsed: "0x0",
  timestamp: "0x0",
  extraData: "0x",
});

/** Lets the other fibers run until `condition` holds. Everything here is in memory. */
const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition() });

/**
 * A node behind a socket, as a member that can push. It is on chain 1, and gives each
 * subscription an id that says who took it: `0xa1` is the first of the node named `a`.
 */
const pusher = (name: string) => {
  let subscriptions = 0;
  const socket = MockSocket.make((message) => {
    const result =
      message.method === "eth_chainId"
        ? "0x1"
        : message.method === "eth_subscribe"
          ? `0x${name}${++subscriptions}`
          : message.method === "eth_unsubscribe"
            ? true
            : `0x${name}`;
    return { jsonrpc: "2.0", id: message.id, result };
  });
  /** How many times the node was asked to subscribe. */
  const subscribed = () =>
    socket.sent.filter((message) => message.method === "eth_subscribe").length;
  return {
    socket,
    subscribed,
    /** Pushes a head under the subscription the node gave last. */
    push: (number: number) =>
      socket.push({
        jsonrpc: "2.0",
        method: "eth_subscription",
        params: { subscription: `0x${name}${subscriptions}`, result: header(number) },
      }),
    /** The node goes away, and takes no connection until it is back. */
    lose: () => {
      socket.reachable = false;
      socket.drop();
    },
    connector: Transport.fromLayer(alone(Transport.ipc()).pipe(Layer.provide(socket.layer))),
  };
};

/** A member that cannot push: it answers every call. */
const plain = Transport.fromLayer(
  Layer.succeed(Transport.Transport)({
    request: (method) => Effect.succeed(method === "eth_chainId" ? "0x1" : "0x7"),
  }),
);

/**
 * A member that can push over one connection that is never lost, whose node answers
 * `eth_subscribe` with what `subscribe` gives.
 */
const scripted = (subscribe: Effect.Effect<unknown, Transport.Error>) => {
  const calls: Array<string> = [];
  let publish: (result: unknown) => void = () => {};
  const connector = Transport.fromLayer(
    Layer.effectContext(
      Effect.gen(function* () {
        const scope = yield* Effect.scope;
        const items = yield* PubSub.unbounded<Transport.PushedItem>();
        publish = (result) => PubSub.publishUnsafe(items, { subscription: "0xsub", result });
        const request: Transport.Transport["Service"]["request"] = (method) =>
          Effect.suspend(() => {
            calls.push(method);
            if (method === "eth_chainId") return Effect.succeed("0x1");
            return method === "eth_subscribe" ? subscribe : Effect.succeed(true);
          });
        return Context.make(Transport.Transport, { request }).pipe(
          Context.add(
            Transport.Subscriptions,
            Transport.subscriptionsOver({ request, items, scope }),
          ),
        );
      }),
    ),
  );
  return { calls, connector, push: (number: number) => publish(header(number)) };
};

const over = <R>(connector: Transport.Connector<R, any>) =>
  Effect.provide(Transport.layer(chain(1).pipe(connector)));

/** The heads a subscription gives, written down as they come. */
const watching = Effect.gen(function* () {
  const seen: Array<bigint> = [];
  const fiber = yield* Eth.subscribe.newHeads().pipe(
    Stream.runForEach((head) => Effect.sync(() => seen.push(head.number!))),
    Effect.forkChild,
  );
  return { seen, fiber };
});

const canPush = Effect.map(Effect.serviceOption(Transport.Subscriptions), Option.isSome);

describe("the subscriptions of a merged transport", () => {
  it.effect("are there when one of its members can push, and only then", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      assert.isFalse(yield* canPush.pipe(over(Transport.fallback([plain, plain]))));
      assert.isTrue(yield* canPush.pipe(over(Transport.fallback([plain, a.connector]))));
      assert.isTrue(
        yield* canPush.pipe(
          over(
            Transport.custom([plain, a.connector], (request, [first]) => first.request(request)),
          ),
        ),
      );
    }),
  );

  it.effect("are held by the first member that can push, whatever the strategy", () =>
    Effect.gen(function* () {
      const [a, b] = [pusher("a"), pusher("b")];
      // every request goes to the member that cannot push
      const routed = Transport.custom([plain, a.connector, b.connector], (request, [first]) =>
        first.request(request),
      );
      yield* Effect.gen(function* () {
        const { seen } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.push(1);
        a.push(2);
        yield* until(() => seen.length === 2);
        assert.deepStrictEqual(seen, [1n, 2n]);
        assert.strictEqual(b.subscribed(), 0);
        assert.strictEqual(yield* Eth.blockNumber(), 7n);
      }).pipe(over(routed));
    }),
  );

  it.effect("move to the next member when the connection of the one that holds them is lost", () =>
    Effect.gen(function* () {
      const [a, b] = [pusher("a"), pusher("b")];
      yield* Effect.gen(function* () {
        const { seen } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.push(1);
        yield* until(() => seen.length === 1);
        a.lose();
        yield* until(() => b.subscribed() === 1);
        b.push(7);
        yield* until(() => seen.length === 2);
        assert.deepStrictEqual(seen, [1n, 7n]);
        // and a subscription made from then on goes where a connection is
        const later = yield* watching;
        yield* until(() => b.subscribed() === 2);
        b.push(8);
        yield* until(() => later.seen.length === 1);
        // the head was pushed under the id of the second subscription alone
        assert.deepStrictEqual([seen, later.seen], [[1n, 7n], [8n]]);
        assert.strictEqual(a.subscribed(), 1);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  it.effect("come round to the first member when the last one is lost", () =>
    Effect.gen(function* () {
      const [a, b] = [pusher("a"), pusher("b")];
      yield* Effect.gen(function* () {
        const { seen } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.lose();
        yield* until(() => b.subscribed() === 1);
        // the first node is back, and the second goes: nobody has a connection yet
        a.socket.reachable = true;
        b.lose();
        yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow);
        assert.strictEqual(a.subscribed(), 1);
        // the first to get one holds the subscription
        yield* TestClock.adjust("1 second");
        yield* until(() => a.subscribed() === 2);
        a.push(3);
        yield* until(() => seen.length === 1);
        assert.deepStrictEqual(seen, [3n]);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  it.effect("stay with a member that is well when an earlier one comes back", () =>
    Effect.gen(function* () {
      const [a, b] = [pusher("a"), pusher("b")];
      yield* Effect.gen(function* () {
        const { seen } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.lose();
        yield* until(() => b.subscribed() === 1);
        a.socket.reachable = true;
        yield* TestClock.adjust("10 seconds");
        yield* until(() => a.socket.connections() === 2);
        b.push(5);
        yield* until(() => seen.length === 1);
        assert.deepStrictEqual(seen, [5n]);
        assert.deepStrictEqual([a.subscribed(), b.subscribed()], [1, 1]);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  it.effect("stay with a member whose connection is replaced at once", () =>
    Effect.gen(function* () {
      const [a, b] = [pusher("a"), pusher("b")];
      yield* Effect.gen(function* () {
        const { seen } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        // a connection that lasted is replaced without a pause: the socket subscribes again
        yield* TestClock.adjust("5 seconds");
        a.socket.drop();
        yield* until(() => a.subscribed() === 2);
        a.push(4);
        yield* until(() => seen.length === 1);
        assert.deepStrictEqual(seen, [4n]);
        assert.strictEqual(b.subscribed(), 0);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  it.effect("go to the next member when the node of one cannot take them", () =>
    Effect.gen(function* () {
      const without = scripted(Effect.fail(RpcError.fromWire({ code: -32601, message: "no" })));
      const second = scripted(Effect.succeed("0xsub"));
      yield* Effect.gen(function* () {
        const { seen } = yield* watching;
        yield* until(() => second.calls.includes("eth_subscribe"));
        second.push(9);
        yield* until(() => seen.length === 1);
        assert.deepStrictEqual(seen, [9n]);
        assert.strictEqual(without.calls.filter((method) => method === "eth_subscribe").length, 1);
      }).pipe(over(Transport.fallback([without.connector, second.connector])));
    }),
  );

  it.effect("fail with what the node answers when another node would answer the same", () =>
    Effect.gen(function* () {
      const refused = RpcError.fromWire({ code: -32602, message: "no such subscription" });
      const [first, second] = [scripted(Effect.fail(refused)), scripted(Effect.succeed("0xsub"))];
      yield* Effect.gen(function* () {
        const { fiber } = yield* watching;
        assert.strictEqual(yield* Effect.flip(Fiber.join(fiber)), refused);
        assert.notInclude(second.calls, "eth_subscribe");
      }).pipe(over(Transport.fallback([first.connector, second.connector])));
    }),
  );

  it.effect("fail with the last failure when no member can take them", () =>
    Effect.gen(function* () {
      const last = RpcError.fromWire({ code: -32004, message: "not here either" });
      const [first, second] = [
        scripted(Effect.fail(RpcError.fromWire({ code: -32601, message: "no" }))),
        scripted(Effect.fail(last)),
      ];
      yield* Effect.gen(function* () {
        const { fiber } = yield* watching;
        assert.strictEqual(yield* Effect.flip(Fiber.join(fiber)), last);
      }).pipe(over(Transport.fallback([first.connector, second.connector])));
    }),
  );
});
