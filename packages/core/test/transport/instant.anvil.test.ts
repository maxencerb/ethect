import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Stream } from "effect";
import { Socket } from "effect/socket";
import { Block, Ev, type Hash, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token, Transfer } from "../contract/definitions.ts";
import { queue, setup } from "../events/kit.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { alone } from "../harness/transports.ts";

// The instant a watch starts: the node is read, and the subscription is taken. Whatever is
// mined between the two has to come all the same, and at once, not with what is mined next.
// Here nothing is mined next: the chain moves every millisecond or two while a watch starts,
// then stops, and what the watcher has is compared with the chain.

/** How many times a watch is started in a test. */
const runs = 30;

/** How long the chain goes on after the watcher gave its first item, run after run. */
const goesOnFor = [0, 0, 1, 1, 2, 3];

/**
 * How long a watcher has to give what the chain holds, once the chain has stopped. Nothing is
 * mined after that, so a watcher that waits for a next block never gives it, however long this
 * is: it only has to be more than a slow machine takes.
 */
const patience = "3 seconds";

/** A WebSocket to the node of the test, beside the HTTP transport a test mines over. */
const webSocket = Effect.flatMap(AnvilNode.AnvilNode, (node) =>
  Layer.build(
    alone(Transport.webSocket(node.wsUrl)).pipe(
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
    ),
  ),
);

/**
 * Does `act` again and again in a fiber of its own, until `stop` is run. `stopped` waits for the
 * one that was under way to finish: nothing happens after it.
 */
const repeating = <A, E, R>(act: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    let stopping = false;
    const fiber = yield* Effect.forkScoped(Effect.repeat(act, { until: () => stopping }));
    return { stop: Effect.sync(() => void (stopping = true)), stopped: Fiber.join(fiber) };
  });

/**
 * Runs a stream in a fiber of its own and notes what it gives. `onFirst` is run with its first
 * item, before anything else: that is the instant a watcher has read the node, and may not
 * have its subscription yet.
 */
const watching = <A, E, R>(stream: Stream.Stream<A, E, R>, onFirst: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const seen: Array<A> = [];
    yield* stream.pipe(
      Stream.runForEach((item) => (seen.push(item) === 1 ? onFirst : Effect.void)),
      Effect.forkScoped,
    );
    return seen;
  });

/** For how long the chain goes on, in this run, after a watcher has its first item. */
const goOn = (run: number) => {
  const millis = goesOnFor[run % goesOnFor.length]!;
  return millis === 0 ? Effect.void : Effect.sleep(millis);
};

const waitUntil = (condition: () => boolean) =>
  Effect.repeat(Effect.sleep("2 millis"), { until: () => condition() }).pipe(
    Effect.timeoutOption(patience),
    Effect.map(Option.isSome),
  );

anvil("a watch started while the chain moves, over a WebSocket", (it) => {
  it.effect(
    "Block.watch has every block the chain has when it stops: none waits for a next one",
    () =>
      Effect.gen(function* () {
        const socket = yield* webSocket;
        const late: Array<string> = [];
        for (let run = 0; run < runs; run++) {
          yield* Effect.gen(function* () {
            // one block after the other, as fast as the node mines them
            const { stop, stopped } = yield* repeating(Chain.mine());
            const seen = yield* watching(Block.watch, Effect.andThen(goOn(run), stop)).pipe(
              Effect.provide(socket),
            );
            yield* stopped;
            const head = (yield* Eth.getBlockByNumber("latest", false))!;
            if (!(yield* waitUntil(() => seen.at(-1)?.hash === head.hash))) {
              late.push(`run ${run}: at block ${seen.at(-1)?.number} of ${head.number}`);
            }
            // and what it has is every block since its first, in order
            assert.deepStrictEqual(
              seen.map((block) => block.number),
              seen.map((_, index) => seen[0]!.number + BigInt(index)),
            );
          }).pipe(Effect.scoped);
        }
        assert.deepStrictEqual(late, []);
      }),
    30_000,
  );

  it.effect(
    "Ev.watch has every event the chain has when it stops: none waits for a next one",
    () =>
      Effect.gen(function* () {
        const { address, alice, carol } = yield* setup;
        const socket = yield* webSocket;
        const late: Array<string> = [];
        let value = 0n;
        for (let run = 0; run < runs; run++) {
          yield* Effect.gen(function* () {
            const fromBlock = (yield* Eth.blockNumber()) + 1n;
            const first = value + 1n;
            // One event in a block of its own, one after the other: a transaction is mined as the
            // node takes it, and the next one is sent without waiting for its receipt.
            let last: Hash.Hash | undefined;
            const { stop, stopped } = yield* repeating(
              Effect.suspend(() =>
                Effect.map(
                  queue(alice, { to: address, data: Token.mint(carol, ++value) }),
                  (hash) => void (last = hash),
                ),
              ),
            );
            // The watch starts once the chain holds an event for it: the first thing it gives is
            // then what it read, at an instant when it may not have its subscription yet.
            yield* Effect.repeat(Effect.sleep("1 millis"), { until: () => last !== undefined });
            const seen = yield* watching(
              Ev.watch(Transfer, { address, fromBlock }),
              Effect.andThen(goOn(run), stop),
            ).pipe(Effect.provide(socket));
            yield* stopped;
            yield* Chain.mined(last!);
            const emitted = Number(value - first) + 1;
            if (!(yield* waitUntil(() => seen.length >= emitted))) {
              late.push(`run ${run}: ${seen.length} events of ${emitted}`);
            }
            // every event since the block it was asked from, once, in order
            assert.deepStrictEqual(
              seen.map((event) => event.value),
              Array.from({ length: seen.length }, (_, index) => first + BigInt(index)),
            );
          }).pipe(Effect.scoped);
        }
        assert.deepStrictEqual(late, []);
      }),
    30_000,
  );
});
