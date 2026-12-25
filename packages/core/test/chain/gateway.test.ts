import { assert, describe } from "@effect/vitest";
import { Effect } from "effect";
import { Block } from "../../src/index.ts";
import * as Gateway from "../events/gateway.ts";
import { random } from "../events/store.ts";
import { inMemory, it, noting, poll } from "../events/unit.ts";
import { cases } from "../harness/night.ts";

/** What is wrong with the blocks a watcher is given of a chain that goes on, with a reorg now and then. */
const run = (seed: number, lags: ReadonlyArray<number>, idle: number) =>
  Effect.gen(function* () {
    const draw = random(seed);
    const gateway = Gateway.make(lags, draw);
    const mine = (blocks: number, depth?: number) =>
      gateway.mine(
        Array.from({ length: blocks }, () => 0),
        depth,
      );
    mine(40);
    return yield* Effect.gen(function* () {
      const { seen, has } = yield* noting(Block.watch);
      yield* has(1);
      // no block comes, and each node shows the head it has: one below the first head is no other chain
      for (let second = 0; second < idle; second++) yield* poll;
      // no reorg goes below the first block it is given: nobody remembers what was there
      mine(15);
      for (let second = 0; second < 60; second++) {
        if (draw() < 0.06) {
          const depth = 1 + Math.floor(draw() * 4);
          mine(depth, depth);
        }
        mine(Math.floor(draw() * 3));
        yield* poll;
      }
      gateway.catchUp();
      for (let second = 0; second < 5; second++) yield* poll;
      const known = new Set([seen[0]!.parentHash]);
      const wrong = seen.flatMap((head) => {
        const isRight = known.has(head.parentHash);
        known.add(head.hash);
        return isRight ? [] : [`blocks before ${head.number} are missing`];
      });
      const isThere = seen.at(-1)!.hash === gateway.first.chain.at().hash;
      return isThere ? wrong : [...wrong, "it is not at the head"];
    }).pipe(Effect.provide(gateway.http), Effect.provideService(Block.Interval, "1 second"));
  });

describe("Block.watch over nodes a few blocks apart behind one URL", () => {
  it.effect.each([
    { lags: [0, 1, 2], idle: 5 },
    // Further apart, no answer tells at once a node that is behind from another chain: three such
    // starts in 300 start over
    { lags: [0, 2, 5], idle: 0 },
  ])("skips no block when they are $lags blocks behind", ({ lags, idle }) =>
    Effect.gen(function* () {
      const bad: Array<string> = [];
      for (let seed = 1; seed <= cases({ day: 10, night: 300 }); seed++) {
        const wrong = yield* run(seed, lags, idle).pipe(inMemory);
        if (wrong.length > 0) bad.push(`seed ${seed}: ${wrong.slice(0, 3).join(", ")}`);
      }
      assert.deepStrictEqual(bad, []);
    }),
  );
});
