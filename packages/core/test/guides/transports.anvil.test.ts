import { assert } from "@effect/vitest";
import { type Duration, Effect, Fiber, Layer, ManagedRuntime, Schedule } from "effect";
import { TestClock } from "effect/testing";
import { Socket } from "effect/socket";
import { anvil as local } from "../../src/chains.ts";
import { type Address, Call, Erc20, Transport, TransportError } from "../../src/index.ts";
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
const supplyOf = (USDC: Address.Address) => Erc20(USDC).totalSupply();

/** "What a transport does by default": two seconds for a call, and no second try. */
const quick = <A, E, R>(supply: Effect.Effect<A, E, R>) =>
  supply.pipe(
    Effect.provideService(Transport.Timeout, "2 seconds"),
    Effect.provideService(Transport.Retries, { while: () => false }),
  );

/** The same section: up to 8 tries more, for a job that runs at night. */
const Stubborn = Layer.succeed(Transport.Retries, {
  schedule: Schedule.max([Schedule.exponential("500 millis"), Schedule.recurs(8)]),
});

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
      const block = yield* Effect.promise(() => runtime.runPromise(Call.blockNumber));
      assert.strictEqual(total, 1000n);
      assert.strictEqual(block, yield* Eth.blockNumber());
      // when the app shuts down: closes the connection
      yield* Effect.promise(() => runtime.dispose());
    }),
  );

  it.effect("the settings of one call: a node that answers is asked once", () =>
    Effect.gen(function* () {
      const supply = supplyOf(yield* deployed);
      const counting = Counting.make();
      assert.strictEqual(yield* quick(supply).pipe(counting.provide), 1000n);
      assert.strictEqual(counting.count("eth_call"), 1);
    }),
  );

  it.effect(
    "a node that is not there is asked four times by default, once or nine if one says",
    () =>
      Effect.gen(function* () {
        const supply = supplyOf(yield* deployed);
        /** How many times a node that is away is asked the read. */
        const asked = <R>(of: Effect.Effect<unknown, unknown, R>, waited: Duration.Input) =>
          Effect.gen(function* () {
            const down = new TransportError.TransportError({
              reason: { _tag: "Unreachable" },
              message: "The node is away",
            });
            let calls = 0;
            const Away = Transport.layer(
              local.pipe(
                Transport.fromLayer(
                  Layer.succeed(Transport.Transport)({
                    request: (method) =>
                      Effect.suspend(() => {
                        if (method === "eth_call") calls++;
                        return Effect.fail(down);
                      }),
                  }),
                ),
              ),
            );
            const reading = yield* of.pipe(Effect.provide(Away), Effect.flip, Effect.forkChild);
            yield* TestClock.adjust(waited);
            assert.strictEqual(yield* Fiber.join(reading), down);
            return calls;
          }).pipe(Effect.provide(TestClock.layer()));
        assert.strictEqual(yield* asked(supply, "3 seconds"), 4);
        assert.strictEqual(yield* asked(quick(supply), 0), 1);
        assert.strictEqual(yield* asked(supply.pipe(Effect.provide(Stubborn)), "3 minutes"), 9);
      }),
  );
});
