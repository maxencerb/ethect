import { assert } from "@effect/vitest";
import { Effect, Layer, Option, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { anvil as local, mainnet } from "../../src/chains.ts";
import { Block, Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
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

  it.effect("refuses a node given for a chain it is not on", () =>
    Effect.gen(function* () {
      const error = yield* Eth.blockNumber().pipe(Transport.on(1), Effect.flip);
      assert.deepStrictEqual(reasonOf(error), { _tag: "WrongChain", expected: 1, actual: 31337 });
      assert.include(error.message, "given for Ethereum (chain 1) is on chain 31337");
    }).pipe(Effect.provide(Chains)),
  );
});
