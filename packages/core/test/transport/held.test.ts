import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Fiber, Layer, PubSub } from "effect";
import { TestClock } from "effect/testing";
import { RpcError, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { chain } from "../harness/chains.ts";
import { canPush, header, pusher, until, watching } from "../harness/pushers.ts";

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
