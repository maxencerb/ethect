import { assert, describe } from "@effect/vitest";
import { Cause, Effect, Exit, Fiber, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Ev, Transport } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { cases } from "../harness/night.ts";
import * as MockNode from "./mockNode.ts";
import { onChain, random, storing } from "./store.ts";
import { inMemory, it, over } from "./unit.ts";

/** The time of a step. A block comes every two of them. */
const step = 500;

/**
 * One URL with three nodes behind it. Each takes every change of the chain, up to five seconds
 * after the first one. Which one answers a request is drawn. Some give the logs they have of a
 * range that goes past their head, with no error, and some refuse it.
 */
const gateway = (draw: () => number) => {
  const members = [0, 5000, 5000].map((most) => {
    const node = MockNode.make({ length: 1 });
    node.limits.orphans = draw() < 0.5;
    return { node, delay: Math.floor(draw() * (most + 1)), isShort: draw() < 0.5, taken: 0 };
  });
  const changes: Array<{ readonly at: number; readonly run: (node: MockNode.MockNode) => void }> =
    [];
  let now = 0;
  const catchUp = () => {
    for (const member of members) {
      while (now >= (changes[member.taken]?.at ?? Infinity) + member.delay) {
        changes[member.taken++]!.run(member.node);
      }
    }
  };
  const answer = (method: string, params: ReadonlyArray<any>) => {
    const { node, isShort } = members[Math.floor(draw() * members.length)]!;
    const head = node.chain.at().number;
    const [filter] = params;
    if (method !== "eth_getLogs" || !isShort || !(BigInt(filter.toBlock ?? 0) > head)) {
      return node.answer(method, params);
    }
    if (BigInt(filter.fromBlock) > head) return [];
    return node.answer(method, [{ ...filter, toBlock: `0x${head.toString(16)}` }]);
  };
  return {
    first: members[0]!.node,
    /** Time goes on, and the first node takes a change of the chain. The others follow. */
    pass: (run?: (node: MockNode.MockNode) => void) => {
      now += step;
      if (run !== undefined) changes.push({ at: now, run });
      catchUp();
    },
    transport: Transport.Transport.of({
      request: (method, params) =>
        Effect.sleep(Math.floor(draw() * 200)).pipe(
          Effect.andThen(
            Effect.try({
              try: () => answer(method, params as ReadonlyArray<unknown>),
              catch: (error) => error as Transport.Error,
            }),
          ),
        ),
    }),
  };
};

const time = Effect.andThen(
  TestClock.adjust(step),
  Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow, { discard: true }),
);

const crash = "the program stopped";

/** One run of an indexer: what it saved, and what its chain holds. */
const run = Effect.fnUntraced(function* (seed: number) {
  const draw = random(seed);
  const { first, pass, transport } = gateway(draw);
  const store = storing();
  const emit = (count: number) => {
    // the same logs on every node
    const logs = Array.from({ length: count }, () => (draw() < 0.7 ? 1 : 0));
    return (node: MockNode.MockNode) => logs.forEach((transfers) => node.emit(transfers));
  };
  pass(emit(40));
  for (let settled = 0; settled < 5000; settled += step) pass();

  // the program: it saves late, stops at any page, and starts again from its store
  const index = Stream.suspend(() =>
    Ev.pages(Transfer, {
      address: MockNode.token,
      fromBlock: 0n,
      maxRange: 2 + Math.floor(draw() * 9),
      after: store.ends(),
    }),
  ).pipe(
    Stream.runForEach((page) =>
      Effect.gen(function* () {
        const last = store.ends().at(-1)?.toBlock ?? -1n;
        assert.isTrue(page.fromBlock <= last + 1n, `a gap after block ${last}`);
        store.save(page);
        if (draw() < 0.3) yield* Effect.sleep(Math.floor(draw() * 4000));
        if (draw() < 0.05) return yield* Effect.fail(crash);
      }),
    ),
    Effect.retry({ while: (error) => error === crash }),
  );
  const isAtHead = () => store.ends().at(-1)?.hash === first.chain.at().hash;

  yield* Effect.gen(function* () {
    const indexing = yield* Effect.forkChild(index);
    for (let steps = 0; steps < 100 || !isAtHead(); steps++) {
      if (steps > 400) assert.fail(`stuck at block ${store.ends().at(-1)?.toBlock}`);
      // a block each second, one in eight after a reorg. Then one now and then
      const isBlock = steps % (steps < 100 ? 2 : 20) === 0;
      if (!isBlock) pass();
      else if (steps >= 100 || draw() < 0.87) pass(emit(1));
      else {
        const depth = 1 + Math.floor(draw() * (draw() < 0.5 ? 3 : 15));
        const others = emit(depth + 1);
        pass((node) => {
          node.reorg(depth, 0);
          others(node);
        });
      }
      yield* time;
      const ended = indexing.pollUnsafe();
      if (ended !== undefined && Exit.isFailure(ended)) assert.fail(Cause.pretty(ended.cause));
    }
    yield* Fiber.interrupt(indexing);
  }).pipe(over({ transport } as never));
  return { saved: store.logs(), chain: onChain(first) };
});

describe("an indexer behind a gateway whose nodes are up to five seconds apart", () => {
  it.effect("saves every log of the chain once, over reorgs, crashes and late saves", () =>
    Effect.gen(function* () {
      // The first four lose logs when what a deep reorg replaced is read again by number.
      const some = Array.from({ length: cases({ day: 26, night: 500 }) }, (_, index) => 1 + index);
      for (const seed of new Set([152, 228, 416, 429, ...some])) {
        const { saved, chain } = yield* run(seed).pipe(inMemory);
        assert.deepStrictEqual(saved, chain, `seed ${seed}`);
      }
    }),
  );
});
