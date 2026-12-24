import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream } from "effect";
import { Block, Ev, type Transport } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import * as Gateway from "./gateway.ts";
import * as MockNode from "./mockNode.ts";
import { noting, poll } from "./unit.ts";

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
const run = (seed: number, source: Ev.Source, over: "http" | "socket") =>
  Effect.gen(function* () {
    const draw = Gateway.random(seed);
    const node = MockNode.make({ length: 1 });
    const mine = () => node.emit(draw() < 0.7 ? 1 : 0);
    for (let block = 0; block < 30; block++) mine();
    const gateway = Gateway.make(node, draw);
    const transport: Layer.Layer<Transport.Transport> = gateway[over];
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
        // two blocks a second: a node that is two behind has a new one a second later
        mine();
        mine();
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
      for (let seed = 1; seed <= 40; seed++) {
        const wrong = yield* run(seed, source, over);
        if (wrong.length > 0) bad.push(`seed ${seed}: ${wrong.slice(0, 3).join(", ")}`);
      }
      assert.deepStrictEqual(bad, []);
    }),
  );
});
