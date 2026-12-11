import { assert } from "@effect/vitest";
import { Effect, Layer, ManagedRuntime, Option, Schedule } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { anvil as local } from "../../src/chains.ts";
import { type Address, Call, Erc20, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { anvil, everyTransport } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { setup } from "../tx/kit.ts";

// The read of `guides/transports`, run as the page has it. Only what surrounds it differs:
// the node is the one of the harness, and the token is the fixture, of which a thousand
// were minted.

// --- the page ---------------------------------------------------------------------------------

/**
 * `supply.ts`: a read of a contract. It names no node: it runs over any transport. The page
 * writes the token as a constant: here it is the one the test deployed.
 */
const supplyOf = (USDC: Address.Address) => Call.read({ to: USDC, data: Erc20.totalSupply() });

/** "Timeouts and retries". The page waits 200 milliseconds before the first retry. */
const patient = <E extends { readonly _tag: string }, R>(
  supply: Effect.Effect<bigint, E, R>,
  first: "200 millis" | "1 millis",
) =>
  supply.pipe(
    // a read: safe to repeat
    Effect.retry({
      while: (error) => error._tag === "TransportError",
      schedule: Schedule.exponential(first),
      times: 3,
    }),
    Effect.timeoutOption("5 seconds"), // None when the node took too long
  );

// --- what surrounds it ------------------------------------------------------------------------

/** The token of the test, with its supply. */
const deployed = Effect.map(setup, ({ token }) => token);

everyTransport("guides/transports: the program does not change", (it) => {
  it.effect("supply.ts gives the same answer, whatever carries it", () =>
    Effect.gen(function* () {
      const supply = supplyOf(yield* deployed);
      assert.strictEqual(yield* supply, 1000n);
    }),
  );
});

anvil("guides/transports", (it) => {
  it.effect("provide it once: one runtime runs every effect, over one WebSocket", () =>
    Effect.gen(function* () {
      const supply = supplyOf(yield* deployed);
      const node = yield* AnvilNode.AnvilNode;
      const WebSocket = Transport.layer(local.pipe(Transport.webSocket(node.wsUrl))).pipe(
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
      );
      // One runtime, one connection, for as long as the app lives.
      const runtime = ManagedRuntime.make(WebSocket);
      const total = yield* Effect.promise(() => runtime.runPromise(supply));
      const block = yield* Effect.promise(() => runtime.runPromise(Call.read(Call.blockNumber)));
      assert.strictEqual(total, 1000n);
      assert.strictEqual(block, yield* Eth.blockNumber());
      // when the app shuts down: closes the connection
      yield* Effect.promise(() => runtime.dispose());
    }),
  );

  it.effect("a read that is retried and timed out: its answer, in an Option", () =>
    Effect.gen(function* () {
      const supply = supplyOf(yield* deployed);
      const counting = Counting.make();
      const total = yield* patient(supply, "200 millis").pipe(counting.provide);
      assert.deepStrictEqual(total, Option.some(1000n));
      // the node answered: nothing was repeated
      assert.strictEqual(counting.count("eth_call"), 1);
    }),
  );

  it.effect("a node that is not there is asked four times: once, and three retries", () =>
    Effect.gen(function* () {
      const supply = supplyOf(yield* deployed);
      const counting = Counting.make();
      const Nowhere = Transport.layer(local.pipe(Transport.http("http://127.0.0.1:1"))).pipe(
        Layer.provide(FetchHttpClient.layer),
      );
      const error = yield* patient(supply.pipe(counting.provide), "1 millis").pipe(
        Effect.provide(Nowhere),
        Effect.flip,
      );
      assert.strictEqual(error._tag, "TransportError");
      assert.strictEqual(counting.count("eth_call"), 4);
    }),
  );
});
