import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Stream } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { anvil as local, mainnet } from "../../src/chains.ts";
import { Block, Call, Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { reasonOf } from "../harness/reasonOf.ts";
import { anvil } from "../harness/anvil.ts";

/** A port of this machine where nothing listens: a node that cannot be reached. */
const nowhere = Transport.http("http://127.0.0.1:9");

/** The node of the test, behind what `merge` makes of its two URLs. */
const over = <Provided>(
  merge: (
    node: AnvilNode.AnvilNode["Service"],
  ) => Transport.Connector<HttpClient.HttpClient | Socket.WebSocketConstructor, Provided>,
  chain = local,
) =>
  Layer.unwrap(
    Effect.map(AnvilNode.AnvilNode, (node) => Transport.layer(chain.pipe(merge(node)))),
  ).pipe(Layer.provide([Socket.layerWebSocketConstructorGlobal, FetchHttpClient.layer]));

anvil("several transports as one, against a node", (it) => {
  it.effect("fallback: a node that cannot be reached is passed, and the next one answers", () =>
    Effect.gen(function* () {
      yield* Anvil.mine(2);
      assert.strictEqual(yield* Eth.blockNumber(), 2n);
      // reads merged into one call go the same way
      const read = yield* Call.all({ chainId: Call.chainId, block: Call.blockNumber });
      assert.deepStrictEqual(read, { chainId: 31337, block: 2n });
    }).pipe(
      Effect.provide(over((node) => Transport.fallback([nowhere, Transport.http(node.httpUrl)]))),
    ),
  );

  it.effect(
    "fallback: requests go over HTTP, and the blocks come from the member that pushes",
    () =>
      Effect.gen(function* () {
        const heads = yield* Block.watch.pipe(Stream.take(3), Stream.runCollect, Effect.forkChild);
        // the head when the watch starts, then one block at a time until three were seen
        yield* Effect.repeat(Anvil.mine(1), { until: () => heads.pollUnsafe() !== undefined });
        const numbers = Array.from(yield* Fiber.join(heads)).map((head) => head.number);
        assert.deepStrictEqual(numbers.slice(1), [numbers[0]! + 1n, numbers[0]! + 2n]);
        assert.isTrue(Option.isSome(yield* Effect.serviceOption(Transport.Subscriptions)));
      }).pipe(
        Effect.provide(
          over((node) =>
            Transport.fallback([Transport.http(node.httpUrl), Transport.webSocket(node.wsUrl)]),
          ),
        ),
      ),
  );

  it.effect("weighted and custom: every member is the node, and each request is answered", () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const merged = over((node) =>
        Transport.routed(
          [
            Transport.weighted([
              [Transport.http(node.httpUrl), 3],
              [Transport.webSocket(node.wsUrl), 1],
            ]),
            Transport.http(node.httpUrl),
          ],
          (request, [shared, mining]) => {
            const member = request.method === "anvil_mine" ? mining : shared;
            asked.push(`${request.method} to ${member.index}`);
            return member.request(request);
          },
        ),
      );
      yield* Effect.gen(function* () {
        yield* Anvil.mine(1);
        const before = yield* Eth.blockNumber();
        yield* Anvil.mine(4);
        assert.strictEqual(yield* Eth.blockNumber(), before + 4n);
      }).pipe(Effect.provide(merged));
      assert.deepStrictEqual(asked, [
        // which chain the whole is on is asked with the first request, and goes where the route says
        "eth_chainId to 0",
        "anvil_mine to 1",
        "eth_blockNumber to 0",
        "anvil_mine to 1",
        "eth_blockNumber to 0",
      ]);
    }),
  );

  it.effect("a member on another chain fails the request, and is not moved on from", () =>
    Effect.gen(function* () {
      const built = over(
        (node) => Transport.fallback([Transport.http(node.httpUrl), nowhere]),
        mainnet,
      );
      const error = yield* Eth.blockNumber().pipe(Effect.provide(built), Effect.flip);
      assert.deepStrictEqual(reasonOf(error), { _tag: "WrongChain", expected: 1, actual: 31337 });
      assert.match(
        error.message,
        /^The transport 127\.0\.0\.1:\d+ given for Ethereum \(chain 1\) is on chain 31337$/,
      );
    }),
  );
});
