import { assert } from "@effect/vitest";
import { Effect, Layer, Option, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { anvil as local, mainnet } from "../../src/chains.ts";
import { Block, Chain, Transport } from "../../src/index.ts";
import { Anvil, Eth, Web3 } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { reasonOf } from "../harness/reasonOf.ts";
import { anvil } from "../harness/anvil.ts";

/** The node of the test as two chains: the one it is on over HTTP, and one it is not on. */
const Chains = Layer.unwrap(
  Effect.map(AnvilNode.AnvilNode, (node) =>
    Transport.chains([
      local.pipe(Transport.http(node.httpUrl)),
      mainnet.pipe(Transport.webSocket(node.wsUrl)),
    ]),
  ),
).pipe(Layer.provide([Socket.layerWebSocketConstructorGlobal, FetchHttpClient.layer]));

anvil("Transport.chains", (it) => {
  it.effect("puts a program on the node of its chain", () =>
    Effect.gen(function* () {
      yield* Anvil.mine(3);
      const onChain = Transport.on(local);
      assert.strictEqual(yield* Eth.blockNumber().pipe(onChain), 3n);
      assert.strictEqual(yield* Transport.chainId.pipe(onChain), 31337);
      const head = yield* Block.watch.pipe(onChain, Stream.runHead);
      assert.strictEqual(Option.getOrThrow(head).number, 3n);
    }).pipe(Effect.provide(Chains)),
  );

  it.effect("is on the node that a chain names, over HTTP and over a WebSocket", () =>
    Effect.gen(function* () {
      const { httpUrl, wsUrl } = yield* AnvilNode.AnvilNode;
      const mine = Chain.make({ ...local, rpc: { http: [httpUrl], webSocket: [wsUrl] } });
      const asked = Effect.all({
        client: Web3.clientVersion(),
        pushes: Effect.map(Effect.serviceOption(Transport.Subscriptions), Option.isSome),
      });
      const http = yield* asked.pipe(Effect.provide(Transport.layer(mine.pipe(Transport.http()))));
      const webSocket = yield* asked.pipe(
        Effect.provide(Transport.layer(mine.pipe(Transport.webSocket()))),
      );
      assert.match(http.client, /^anvil/);
      assert.deepStrictEqual([http.pushes, webSocket], [false, { ...http, pushes: true }]);
    }).pipe(Effect.provide([Socket.layerWebSocketConstructorGlobal, FetchHttpClient.layer])),
  );

  it.effect("refuses a node given for a chain it is not on", () =>
    Effect.gen(function* () {
      const error = yield* Eth.blockNumber().pipe(Transport.on(1), Effect.flip);
      assert.deepStrictEqual(reasonOf(error), { _tag: "WrongChain", expected: 1, actual: 31337 });
      assert.include(error.message, "given for Ethereum (chain 1) is on chain 31337");
    }).pipe(Effect.provide(Chains)),
  );
});
