import { assert, describe } from "@effect/vitest";
import { Deferred, Effect, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Block, RpcError, Transport } from "../../src/index.ts";
import { it, noting } from "../events/unit.ts";
import { cut } from "../harness/cut.ts";
import * as MockChain from "../harness/mockChain.ts";
import { taking } from "../harness/taking.ts";
import { settled } from "../harness/waits.ts";

// Some public nodes take `eth_subscribe` and push no head, for an hour or for good, while they answer
// everything else. The blocks here are 12 s apart: a node that is asked for them is asked every 4 s.

const SLOT = 12;

/** A chain, a node that pushes its heads when a test says so, and the time in seconds. */
const make = (
  /** What becomes of the answer to a request for the latest block: it is the first, or it is a look. */
  answered: (answer: unknown, isLook: boolean) => Effect.Effect<unknown, Transport.Error> = (
    answer,
  ) => Effect.succeed(answer),
) =>
  Effect.gen(function* () {
    const chain = MockChain.make({ length: 5, blockTime: SLOT });
    /** When the latest block was asked for. */
    const looks: Array<number> = [];
    let second = 0;
    const node = yield* taking(
      Transport.Transport.of({
        request: (method, params) => {
          const answer = chain.transport.request(method, params);
          if ((params as ReadonlyArray<unknown>)[0] !== "latest") return answer;
          looks.push(second);
          const isLook = looks.length > 1;
          return Effect.flatMap(answer, (answer) => answered(answer, isLook));
        },
      }),
    );
    return {
      ...node,
      chain,
      looks,
      /** The node pushes the block at the head, or at a height. */
      push: (number?: number) => node.push("newHeads", [chain.wireAt(number)]),
      /** The heads a watcher is given: the number of each, and when it came. */
      watching: node.run(noting(Stream.map(Block.watch, ({ number }) => `${number} at ${second}`))),
      /** Lets seconds go by, with something done at the start of each. */
      pass: (seconds: number, at: (second: number) => void = () => {}) =>
        Effect.gen(function* () {
          for (const end = second + seconds; second < end;) {
            at(second);
            yield* settled;
            second++;
            yield* TestClock.adjust("1 second");
            yield* settled;
          }
        }),
    };
  });

/** What is done at the start of each slot. */
const eachSlot = (run: (slot: number) => void) => (second: number) => {
  if (second > 0 && second % SLOT === 0) run(second / SLOT);
};

describe("Block.watch, over a node that takes the subscription and pushes no head", () => {
  it.effect(
    "asks it after 16 s, then every 4 s: each block comes as from a node that is asked",
    () =>
      Effect.gen(function* () {
        const { chain, looks, pass, taken, left, watching } = yield* make();
        const { seen, fiber } = yield* watching;
        yield* pass(
          61,
          eachSlot(() => chain.mine()),
        );
        assert.deepStrictEqual(seen, ["4 at 0", "5 at 16", "6 at 28", "7 at 40", "8 at 52"]);
        assert.deepStrictEqual(looks, [0, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60]);
        // it keeps its subscription: the node may push again
        assert.deepStrictEqual([taken, left], [["newHeads"], []]);
        assert.isUndefined(fiber.pollUnsafe());
      }),
  );

  it.effect("is asked at the pace of `Block.Interval` when it is set", () =>
    Effect.gen(function* () {
      const { chain, looks, pass, watching } = yield* make();
      const { seen } = yield* watching.pipe(Effect.provideService(Block.Interval, "2 seconds"));
      yield* pass(
        27,
        eachSlot(() => chain.mine()),
      );
      // 8 s after the first block, and 16 s after that. Then every 2 s, for as long as 8 s
      assert.deepStrictEqual(looks, [0, 8, 24, 26]);
      assert.deepStrictEqual(seen, ["4 at 0", "5 at 24", "6 at 26"]);
    }),
  );

  it.effect("is never asked when `Block.Interval` is infinite", () =>
    Effect.gen(function* () {
      const { chain, looks, pass, watching } = yield* make();
      yield* watching.pipe(Effect.provideService(Block.Interval, "Infinity"));
      yield* pass(
        600,
        eachSlot(() => chain.mine()),
      );
      assert.deepStrictEqual(looks, [0]);
    }),
  );

  it.effect("is not asked without end when `Block.Interval` is 0", () =>
    Effect.gen(function* () {
      const { looks, pass, watching } = yield* make();
      yield* watching.pipe(Effect.provideService(Block.Interval, 0));
      yield* pass(60);
      // after 4 ms, 8, 16...
      assert.strictEqual(looks.length, 1 + 13);
    }),
  );

  it.effect("stops after an hour, and starts again: each block is given once, and in order", () =>
    Effect.gen(function* () {
      const { chain, looks, pass, push, watching } = yield* make();
      const { seen } = yield* watching;
      const isSilent = (slot: number) => slot > 300 && slot <= 400;
      yield* pass(
        500 * SLOT + 1,
        eachSlot((slot) => {
          chain.mine();
          if (!isSilent(slot)) push();
        }),
      );
      assert.deepStrictEqual(
        seen.map((head) => parseInt(head)),
        Array.from({ length: 501 }, (_, index) => 4 + index),
      );
      // The last push comes at 3,600 s, and the next one at 4,812 s. The blocks in between are found 4 s
      // late, and nothing is asked once the node pushes again
      assert.deepStrictEqual(looks.slice(0, 3), [0, 3616, 3620]);
      assert.isTrue(seen.includes("404 at 4804"));
      assert.deepStrictEqual(looks.slice(-3), [4804, 4808, 4812]);
    }),
  );

  it.effect("a reorg that a look finds is walked as one that is pushed", () =>
    Effect.gen(function* () {
      const { chain, pass, push, watching } = yield* make();
      const { seen } = yield* watching;
      yield* pass(
        26,
        eachSlot((slot) => {
          if (slot === 1) return (chain.mine(), push());
          // the block that was pushed is replaced by two, and nobody says it
          chain.reorg(1, 2);
        }),
      );
      assert.deepStrictEqual(seen, ["4 at 0", "5 at 12"]);
      yield* pass(2);
      assert.deepStrictEqual(seen, ["4 at 0", "5 at 12", "5 at 28", "6 at 28"]);
    }),
  );

  it.effect("a block that takes the place of the last one is new: the next look is soon", () =>
    Effect.gen(function* () {
      const { chain, pass, push, watching } = yield* make();
      const { seen } = yield* watching;
      yield* pass(
        50,
        eachSlot((slot) => {
          if (slot === 1) return (chain.mine(), push());
          if (slot === 2) return chain.reorg(1, 1);
          chain.mine();
        }),
      );
      assert.deepStrictEqual(seen, ["4 at 0", "5 at 12", "5 at 28", "6 at 40"]);
    }),
  );

  it.effect("is joined while it is looked at, and not once the request that looked was cut", () =>
    Effect.gen(function* () {
      const { chain, pass, run, taken, watching } = yield* make();
      // what a server does to a request that is over: its timers never go off
      yield* cut(run(Stream.runDrain(Block.watch)));
      yield* settled;
      yield* pass(20);
      yield* watching;
      assert.strictEqual(taken.length, 1);
      yield* pass(2);
      // its look was due at 16 s, and is 5 s late: this one takes a subscription of its own
      const { seen } = yield* watching;
      yield* pass(3600);
      yield* watching;
      assert.strictEqual(taken.length, 2);
      chain.mine();
      yield* pass(120);
      assert.strictEqual(seen.length, 2);
    }),
  );
});

describe("Block.watch, over a node that pushes its heads on time", () => {
  it.effect("asks it nothing for an hour, but once for each slot that is missed", () =>
    Effect.gen(function* () {
      const { chain, looks, pass, push, watching } = yield* make();
      const { seen } = yield* watching;
      const missed = [50, 120, 200, 201];
      yield* pass(
        3601,
        eachSlot((slot) => {
          if (missed.includes(slot)) return;
          chain.mine();
          push();
        }),
      );
      assert.strictEqual(seen.length, 1 + 300 - missed.length);
      // 16 s after the last block, which finds none: the next look would be 32 s later. Two slots missed in
      // a row are one look too
      assert.deepStrictEqual(looks, [0, 49 * SLOT + 16, 119 * SLOT + 16, 199 * SLOT + 16]);
      assert.strictEqual(chain.calls.length, 4);
    }),
  );

  it.effect("leaves a quiet chain alone: 32 requests in an hour with no block", () =>
    Effect.gen(function* () {
      const { chain, looks, pass, watching } = yield* make();
      const { seen } = yield* watching;
      yield* pass(3600);
      assert.deepStrictEqual(looks.slice(0, 7), [0, 16, 48, 112, 232, 352, 472]);
      assert.strictEqual(chain.calls.length, 1 + 32);
      assert.deepStrictEqual(seen, ["4 at 0"]);
    }),
  );

  it.effect("a head that comes while a look is on its way is given at once, and once", () =>
    Effect.gen(function* () {
      const isAnswered = yield* Deferred.make<void>();
      const { chain, looks, pass, push, watching } = yield* make((answer, isLook) =>
        isLook ? Effect.as(Deferred.await(isAnswered), answer) : Effect.succeed(answer),
      );
      const { seen } = yield* watching;
      yield* pass(16, (second) => {
        if (second === 15) chain.mine();
      });
      assert.strictEqual(looks.length, 2);
      yield* pass(1, () => push());
      assert.deepStrictEqual(seen, ["4 at 0", "5 at 16"]);
      yield* Deferred.succeed(isAnswered, undefined);
      yield* pass(10);
      assert.deepStrictEqual(seen, ["4 at 0", "5 at 16"]);
    }),
  );

  it.effect("a head that is pushed after a look found it is not given again", () =>
    Effect.gen(function* () {
      const { chain, looks, pass, push, watching } = yield* make();
      const { seen } = yield* watching;
      yield* pass(17, (second) => {
        if (second === 15) chain.mine();
        if (second === 16) push();
      });
      assert.deepStrictEqual(seen, ["4 at 0", "5 at 16"]);
      // the node does push: it is left alone again
      yield* pass(14);
      assert.deepStrictEqual(looks, [0, 16]);
    }),
  );

  it.effect("a look at a node that is a block behind says nothing, and asks nothing more", () =>
    Effect.gen(function* () {
      let before: unknown;
      const { chain, looks, pass, push, watching } = yield* make((answer, isLook) =>
        Effect.succeed(isLook ? before : answer),
      );
      const { seen } = yield* watching;
      yield* pass(100, (second) => {
        if (second !== 1) return;
        before = chain.wireAt();
        chain.mine();
        push();
      });
      assert.deepStrictEqual(seen, ["4 at 0", "5 at 1"]);
      assert.deepStrictEqual(looks, [0, 17, 49]);
      assert.strictEqual(chain.calls.length, 3);
    }),
  );

  it.effect("a look that fails ends nothing, and is made again as one that finds nothing", () =>
    Effect.gen(function* () {
      const { chain, looks, pass, push, watching } = yield* make((answer, isLook) =>
        isLook
          ? Effect.fail(RpcError.fromWire({ code: -32603, message: "Internal error" }))
          : Effect.succeed(answer),
      );
      const { seen, fiber } = yield* watching;
      yield* pass(120);
      assert.deepStrictEqual(looks, [0, 16, 48, 112]);
      assert.isUndefined(fiber.pollUnsafe());
      chain.mine();
      push();
      yield* pass(1);
      assert.deepStrictEqual(seen, ["4 at 0", "5 at 120"]);
    }),
  );
});
