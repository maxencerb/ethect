import { assert, describe } from "@effect/vitest";
import { Effect, PubSub, Stream } from "effect";
import { Block, Ev, Transport, TransportError } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { it, noting, poll } from "./unit.ts";

const unreachable = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node could not be reached",
});

/**
 * A node that pushes over a socket which stays open, and is read another way, as with an HTTP
 * transport and a socket in `Transport.fallback`. What is read can fail while the socket stands.
 */
const apart = Effect.gen(function* () {
  const node = MockNode.make({ length: 3 });
  const items = yield* PubSub.unbounded<Transport.PushedItem>();
  const scope = yield* Effect.scope;
  let isDown = false;
  let subscribed = 0;
  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.suspend(() =>
        isDown ? Effect.fail(unreachable) : node.transport.request(method, params),
      ),
  });
  const subscriptions = Transport.subscriptionsOver({
    request: (method) =>
      Effect.sync(() => (method === "eth_subscribe" ? `0x${++subscribed}` : true)),
    items,
    scope,
    // one connection, that nothing replaces for as long as the test runs
    connections: Stream.concat(Stream.make(0), Stream.never),
  });
  return {
    node,
    down: (is: boolean) => {
      isDown = is;
    },
    over: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(Transport.Transport, transport),
        Effect.provideService(Transport.Subscriptions, subscriptions),
      ),
  };
});

describe("a socket that stays open while what is read over another way fails", () => {
  it.effect("Ev.watch reads again what it could not, and misses no event", () =>
    Effect.gen(function* () {
      const { node, down, over } = yield* apart;
      node.emit();
      down(true);
      const { seen, fiber } = yield* over(
        noting(
          Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(Stream.map(told)),
        ),
      );
      for (let second = 0; second < 3; second++) yield* poll;
      assert.deepStrictEqual([seen, fiber.pollUnsafe()], [[], undefined]);
      down(false);
      for (let second = 0; second < 5; second++) yield* poll;
      assert.deepStrictEqual(seen, ["+1@3"]);
    }),
  );

  it.effect("Block.watch gives the latest block once it can be read", () =>
    Effect.gen(function* () {
      const { down, over } = yield* apart;
      down(true);
      const { seen } = yield* over(noting(Block.watch));
      for (let second = 0; second < 3; second++) yield* poll;
      down(false);
      for (let second = 0; second < 5; second++) yield* poll;
      assert.deepStrictEqual(
        seen.map(({ number }) => number),
        [2n],
      );
    }),
  );
});
