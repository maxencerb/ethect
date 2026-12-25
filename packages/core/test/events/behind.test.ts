import { assert, describe } from "@effect/vitest";
import { Effect, Fiber, Layer, Queue, Stream } from "effect";
import { Block, Ev, RpcError, Transport } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { told } from "./kit.ts";
import * as Gateway from "./gateway.ts";
import { cases } from "../harness/night.ts";
import * as MockNode from "./mockNode.ts";
import { allOf, random, wrongIn } from "./store.ts";
import { inMemory, it, noting, over, poll } from "./unit.ts";

/**
 * A chain that goes on, with a reorg now and then, watched from a block in its past through a
 * gateway. The connection goes and comes back a few times, or the filter.
 */
const run = (
  seed: number,
  source: Ev.Source,
  through: "http" | "socket",
  lags: ReadonlyArray<number>,
) =>
  Effect.gen(function* () {
    const draw = random(seed);
    const gateway = Gateway.make(lags, draw);
    const mine = (blocks: number, depth?: number) =>
      gateway.mine(
        Array.from({ length: blocks }, () => (draw() < 0.7 ? 1 : 0)),
        depth,
      );
    mine(40);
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
          mine(depth, depth);
        }
        mine(Math.floor(draw() * 3));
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
      // what a connection may have missed comes once every node has it
      for (let second = 0; second < 22; second++) {
        gateway.push();
        yield* poll;
        mine(2);
        gateway.catchUp();
      }
      gateway.push();
      for (let second = 0; second < 5; second++) yield* poll;
      const ended = fiber.pollUnsafe();
      yield* Fiber.interrupt(fiber);
      return ended === undefined
        ? wrongIn(seen, allOf(gateway.first))
        : [`ended: ${String(ended)}`];
    }).pipe(Effect.provide(transport), Effect.provideService(Block.Interval, "1 second"));
  });

/**
 * How many blocks each node is behind. With 8 blocks read by their hash, and not 16, a
 * subscription loses events in seeds 61 and 96 of the last ones.
 */
const some = Array.from({ length: cases({ day: 7, night: 150 }) }, (_, index) => 1 + index);
const gateways = [
  { lags: [0, 1, 2], seeds: some },
  { lags: [0, 2, 5], seeds: some },
  { lags: [0, 3, 8], seeds: [...new Set([...some, 61, 96])] },
];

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
      for (const { lags, seeds } of gateways) {
        for (const seed of seeds) {
          const wrong = yield* run(seed, source, over, lags).pipe(inMemory);
          if (wrong.length > 0)
            bad.push(`${lags.join(" ")}, seed ${seed}: ${wrong.slice(0, 3).join(", ")}`);
        }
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
    { name: "Ev.filter", source: Ev.filter, last: 86 },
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

  /** Watches a chain of so many blocks, each with an event, whose node starts again as another chain. */
  const restarted = (blocks: number, source: Ev.Source) =>
    Effect.gen(function* () {
      const [node, again] = [MockNode.make({ length: 1 }), MockNode.make({ length: 3 })];
      for (let block = 0; block < blocks; block++) node.emit();
      again.reorg(3);
      again.emit();
      let answers = node;
      const transport = Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => answers.transport.request(method, params)),
      });
      return yield* Effect.gen(function* () {
        const { seen, has, fiber } = yield* noting(
          Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(
            Stream.provideService(Ev.Source, source),
          ),
        );
        yield* has(blocks);
        yield* poll;
        answers = again;
        yield* poll;
        yield* poll;
        const ended = fiber.pollUnsafe();
        yield* Fiber.interrupt(fiber);
        return { wrong: wrongIn(seen, allOf(again)), ended };
      }).pipe(over({ transport } as never));
    });

  it.effect.each([
    { name: "Ev.polling", source: Ev.polling },
    { name: "Ev.filter", source: Ev.filter },
  ])(
    "$name: takes all back when the node starts again as another chain, or says it cannot",
    ({ source }) =>
      Effect.gen(function* () {
        const { wrong, ended } = yield* restarted(30, source);
        assert.deepStrictEqual([wrong, ended], [[], undefined]);
        // the first events of these are forgotten: none can be taken back
        const long = yield* restarted(400, source);
        assert.match(
          String(long.ended),
          /EvReplaced: None of the last blocks read is on this chain/,
        );
      }),
  );

  /**
   * Watches a chain of so many blocks, each with an event, whose node takes another one with no word
   * of it: the filter stays, and so does the connection. It tells of the new logs, and of no lost one.
   */
  const swapped = (
    { blocks, depth, more }: { blocks: number; depth: number; more: number },
    through: "http" | "socket",
  ) =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 1 });
      for (let block = 0; block < blocks; block++) node.emit();
      const pushes = yield* Queue.unbounded<unknown>();
      const push = Effect.sync(() =>
        Queue.offerAllUnsafe(
          pushes,
          node.news().filter((log) => !(log as { readonly removed: boolean }).removed),
        ),
      );
      const http = Layer.succeed(Transport.Transport)({
        request: (method, params) =>
          Effect.map(node.transport.request(method, params), (answer) =>
            method === "eth_getFilterChanges"
              ? (answer as ReadonlyArray<{ readonly removed: boolean }>).filter(
                  (log) => !log.removed,
                )
              : answer,
          ),
      } as Transport.Transport["Service"]);
      const socket = Layer.succeed(Transport.Subscriptions)({
        opened: ([kind]) =>
          kind === "logs"
            ? Stream.concat(
                // what was pushed to the subscription before this one is gone with it
                Stream.fromEffect(
                  Effect.as(Queue.clear(pushes), { id: "0x1", items: Stream.fromQueue(pushes) }),
                ),
                Stream.never,
              )
            : Stream.fail(RpcError.fromWire({ code: -32601, message: "Method not found" })),
        subscribe: () => Stream.never,
      });
      return yield* Effect.gen(function* () {
        const { seen, has, fiber } = yield* noting(
          Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }),
        );
        node.news();
        yield* has(blocks);
        // the reading that a connection starts with is over
        for (let block = 0; block < 40; block++) {
          node.emit(0);
          yield* poll;
        }
        node.reorg(depth + 40, 0);
        for (let block = 0; block < more; block++) {
          node.emit();
          yield* push;
          yield* poll;
        }
        yield* poll;
        const ended = fiber.pollUnsafe();
        yield* Fiber.interrupt(fiber);
        return { wrong: wrongIn(seen, allOf(node)), ended: String(ended) };
      }).pipe(
        Effect.provide(through === "http" ? http : Layer.merge(http, socket)),
        Effect.provideService(Block.Interval, "1 second"),
      );
    });

  it.effect.each(["http", "socket"] as const)(
    "over %s, a chain that is replaced with no word of it is found out by its events",
    (through) =>
      Effect.gen(function* () {
        // all of it, as `anvil_reset` does: the new chain is shorter, then longer
        for (const more of [3, 90]) {
          const { wrong, ended } = yield* swapped({ blocks: 30, depth: 30, more }, through);
          assert.deepStrictEqual([wrong, ended], [[], "undefined"]);
        }
        // and part of it
        const part = yield* swapped({ blocks: 400, depth: 200, more: 250 }, through);
        assert.deepStrictEqual([part.wrong, part.ended], [[], "undefined"]);
        // further down than the events that are remembered: none of those can be taken back
        const deep = yield* swapped({ blocks: 400, depth: 300, more: 350 }, through);
        assert.include(deep.ended, "EvReplaced");
      }),
  );

  it.effect("gives an event again when its block comes back, however far below the head", () =>
    Effect.gen(function* () {
      const [node, other] = [MockNode.make({ length: 30 }), MockNode.make({ length: 31 })];
      node.emit();
      node.chain.mine(14);
      // a longer chain without that block, for a time
      other.reorg(1);
      other.chain.mine(16);
      let answers = node;
      let isLost = false;
      // the filter tells of nothing: that node was on the first chain all along
      const filters = (method: string) =>
        Effect.suspend((): Effect.Effect<unknown, Transport.Error> => {
          if (method !== "eth_getFilterChanges") return Effect.succeed("0x1");
          if (!isLost) return Effect.succeed([]);
          isLost = false;
          return Effect.fail(RpcError.fromWire({ code: -32000, message: "filter not found" }));
        });
      const transport = Transport.Transport.of({
        request: (method, params) =>
          method.includes("Filter")
            ? filters(method)
            : Effect.suspend(() => answers.transport.request(method, params)),
      });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(
          Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(
            Stream.map(told),
            Stream.provideService(Ev.Source, Ev.filter),
          ),
        );
        yield* has(1);
        yield* poll;
        answers = other;
        isLost = true;
        yield* poll;
        yield* has(2);
        node.chain.mine(10);
        answers = node;
        for (let block = 55; block <= 78; block++) {
          node.emit(0);
          yield* poll;
        }
        yield* has(3);
        assert.deepStrictEqual(seen, ["+1@30", "-1@30", "+1@30"]);
      }).pipe(over({ transport } as never));
    }),
  );

  /** A node behind a URL that gives no log for some ranges, as one that is late does. */
  const without = (node: MockNode.MockNode, isLate: (from: number) => boolean) => {
    const late = { asked: 0 };
    const transport = Transport.Transport.of({
      request: (method, params) =>
        Effect.suspend((): Effect.Effect<unknown, Transport.Error> => {
          const [filter] = params as ReadonlyArray<{ readonly fromBlock?: string }>;
          const isRange = method === "eth_getLogs" && filter?.fromBlock !== undefined;
          if (!isRange || !isLate(Number(filter.fromBlock))) {
            return node.transport.request(method, params);
          }
          late.asked++;
          return Effect.succeed([]);
        }),
    });
    return { late, run: over({ transport } as never) };
  };
  const filtered = noting(
    Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(
      Stream.map(told),
      Stream.provideService(Ev.Source, Ev.filter),
    ),
  );

  it.effect("takes nothing back for a range that a node which is late gave", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 20 });
      node.emit();
      const { late, run } = without(node, (from) => from === 5 && late.asked < 2);
      yield* Effect.gen(function* () {
        const { seen, has } = yield* filtered;
        yield* has(1);
        yield* poll;
        // the filter is lost, and the blocks since the first range are read by number
        node.forget();
        node.chain.mine(30);
        for (let block = 51; block <= 54; block++) {
          node.emit(0);
          yield* poll;
        }
        node.emit();
        yield* poll;
        yield* has(2);
        assert.deepStrictEqual(seen, ["+1@20", "+2@55"]);
        assert.strictEqual(late.asked, 2);
      }).pipe(run);
    }),
  );

  it.effect("reads the blocks of the start once more until they hold what was given", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 20 });
      node.emit();
      let isLate = true;
      const { late, run } = without(node, (from) => from === 5 && isLate);
      yield* Effect.gen(function* () {
        const { seen, has, fiber } = yield* filtered;
        yield* has(1);
        for (let block = 21; block <= 52; block++) {
          node.emit(0);
          yield* poll;
        }
        for (let second = 0; second < 30; second++) yield* poll;
        assert.isAbove(late.asked, 10);
        assert.deepStrictEqual([seen.length, fiber.pollUnsafe()], [1, undefined]);
        isLate = false;
        for (let second = 0; second < 3; second++) yield* poll;
        node.emit();
        yield* poll;
        yield* has(2);
        assert.deepStrictEqual(seen, ["+1@20", "+2@53"]);
      }).pipe(run);
    }),
  );

  it.effect("fails after a minute when a node never gives them again, and says it", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 20 });
      node.emit();
      const { run } = without(node, (from) => from === 5);
      yield* Effect.gen(function* () {
        const { seen, has, fiber } = yield* filtered;
        yield* has(1);
        for (let block = 21; block <= 52; block++) {
          node.emit(0);
          yield* poll;
        }
        for (let second = 0; second < 62; second++) yield* poll;
        assert.isDefined(fiber.pollUnsafe());
        const error = yield* Effect.flip(Fiber.join(fiber));
        assert.strictEqual(
          (error as Error).message,
          "The node is at block 52, and it does not give the logs of block 20 any more: it is behind, or it is another chain",
        );
        assert.deepStrictEqual(seen, ["+1@20"]);
      }).pipe(run);
    }),
  );
});
