import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream } from "effect";
import { Block, Ev, Transport } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import * as Gateway from "./gateway.ts";
import * as MockNode from "./mockNode.ts";
import { random } from "./store.ts";
import { noting, over, poll } from "./unit.ts";

/** Every log of the chain as it is, by its block and what it holds. */
const onChain = (node: MockNode.MockNode) =>
  (
    node.answer("eth_getLogs", [{ fromBlock: "0x0", toBlock: "latest" }]) as ReadonlyArray<{
      readonly blockHash: string;
      readonly data: string;
    }>
  ).map(({ blockHash, data }) => `${blockHash} ${BigInt(data)}`);

/** What is wrong with what a watcher was given, read in order. Nothing, when it is right. */
const wrongIn = (events: ReadonlyArray<Ev.Of<typeof Transfer>>, chain: ReadonlyArray<string>) => {
  const wrong: Array<string> = [];
  const given = new Map<string, "given" | "taken back">();
  for (const { log, value } of events) {
    const key = `${log.blockHash} ${value}`;
    const place = `${value}@${log.blockNumber}`;
    if (log.removed) {
      if (given.get(key) !== "given") wrong.push(`took back ${place}, which was not there`);
      if (chain.includes(key)) wrong.push(`took back ${place}, which is on the chain`);
      given.set(key, "taken back");
    } else {
      if (given.has(key)) wrong.push(`gave ${place} twice`);
      given.set(key, "given");
    }
  }
  for (const key of chain) if (!given.has(key)) wrong.push(`missed ${key}`);
  for (const [key, state] of given) {
    if (state === "given" && !chain.includes(key)) wrong.push(`never took back ${key}`);
  }
  return wrong;
};

/**
 * A chain that goes on, with a reorg now and then, watched from a block in its past through a
 * gateway. The connection goes and comes back a few times, or the filter.
 */
const run = (seed: number, source: Ev.Source, through: "http" | "socket") =>
  Effect.gen(function* () {
    const draw = random(seed);
    const node = MockNode.make({ length: 1 });
    const mine = () => node.emit(draw() < 0.7 ? 1 : 0);
    for (let block = 0; block < 30; block++) mine();
    const gateway = Gateway.make(node, draw);
    const transport: Layer.Layer<Transport.Transport> = gateway[through];
    return yield* Effect.gen(function* () {
      const { seen, fiber } = yield* noting(
        Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(
          Stream.provideService(Ev.Source, source),
        ),
      );
      gateway.connect();
      let away = 0;
      for (let second = 0; second < 60; second++) {
        if (draw() < 0.06) {
          const depth = 1 + Math.floor(draw() * 4);
          node.reorg(depth, 0);
          for (let block = 0; block < depth; block++) mine();
        }
        for (let blocks = Math.floor(draw() * 3); blocks > 0; blocks--) mine();
        gateway.push();
        if (away > 0 && --away === 0) gateway.connect();
        else if (away === 0 && draw() < 0.08) {
          gateway.drop();
          away = 1 + Math.floor(draw() * 5);
        }
        yield* poll;
      }
      gateway.catchUp();
      if (away > 0) gateway.connect();
      // what a connection may have missed comes once they are eight blocks deep
      for (let second = 0; second < 14; second++) {
        gateway.push();
        yield* poll;
        mine();
        mine();
      }
      gateway.push();
      for (let second = 0; second < 5; second++) yield* poll;
      const ended = fiber.pollUnsafe();
      yield* Fiber.interrupt(fiber);
      return ended === undefined ? wrongIn(seen, onChain(node)) : [`ended: ${String(ended)}`];
    }).pipe(Effect.provide(transport), Effect.provideService(Block.Interval, "1 second"));
  });

describe("Ev.watch over nodes a few blocks apart behind one URL", () => {
  it.effect.each([
    { name: "Ev.polling over HTTP", source: Ev.polling, over: "http" },
    { name: "Ev.filter, which the node forgets", source: Ev.filter, over: "http" },
    {
      name: "Ev.subscription, whose connection goes and comes back",
      source: Ev.subscription,
      over: "socket",
    },
  ] as const)("$name: gives every log once, and takes it back once", ({ source, over }) =>
    Effect.gen(function* () {
      const bad: Array<string> = [];
      for (let seed = 1; seed <= 30; seed++) {
        const wrong = yield* run(seed, source, over);
        if (wrong.length > 0) bad.push(`seed ${seed}: ${wrong.slice(0, 3).join(", ")}`);
      }
      assert.deepStrictEqual(bad, []);
    }),
  );

  it.effect("waits for a block that a node does not have yet, and takes nothing back for it", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 20 });
      node.emit();
      node.emit();
      const behind = MockNode.make({ length: 20 });
      let answers = node;
      const transport = Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => answers.transport.request(method, params)),
      });
      yield* Effect.gen(function* () {
        const { seen, has, fiber } = yield* noting(
          Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(
            Stream.provideService(Ev.Source, Ev.filter),
          ),
        );
        yield* has(2);
        // the filter is lost with its node. The one that answers next has none of the two blocks
        behind.emit();
        behind.reorg(1, 0);
        answers = behind;
        for (let second = 0; second < 50; second++) yield* poll;
        assert.deepStrictEqual([seen.length, fiber.pollUnsafe()], [2, undefined]);
        // it gets there
        answers = node;
        node.emit();
        for (let second = 0; second < 5; second++) yield* poll;
        assert.deepStrictEqual(
          seen.map(({ log }) => [log.blockNumber, log.removed]),
          [
            [20n, false],
            [21n, false],
            [22n, false],
          ],
        );
      }).pipe(over({ transport } as never));
    }),
  );

  it.effect.each([
    { name: "Ev.polling", source: Ev.polling, last: 102 },
    // the blocks at its end were not read once more yet: it goes on from before them
    { name: "Ev.filter", source: Ev.filter, last: 94 },
  ])(
    "$name: fails after a minute when the node never gets back to what was read",
    ({ source, last }) =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 102 });
        node.emit();
        // a node of development that started again
        const again = MockNode.make({ length: 9 });
        again.reorg(8);
        let answers = node;
        const transport = Transport.Transport.of({
          request: (method, params) =>
            Effect.suspend(() => answers.transport.request(method, params)),
        });
        yield* Effect.gen(function* () {
          const { seen, has, fiber } = yield* noting(
            Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(
              Stream.provideService(Ev.Source, source),
            ),
          );
          yield* has(1);
          answers = again;
          for (let second = 0; second < 58; second++) yield* poll;
          assert.deepStrictEqual([seen.length, fiber.pollUnsafe()], [1, undefined]);
          for (let second = 0; second < 5; second++) yield* poll;
          assert.isDefined(fiber.pollUnsafe());
          const error = yield* Effect.flip(Fiber.join(fiber));
          assert.strictEqual(
            (error as Error).message,
            `The node is at block 8, and the last block read is ${last}: it is behind, or it is another chain`,
          );
        }).pipe(over({ transport } as never));
      }),
  );
});
