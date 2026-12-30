import { assert, describe } from "@effect/vitest";
import { Effect, Fiber, Layer, Schedule, Stream } from "effect";
import { Abi, Block, Ev, RpcError, Transport, TransportError } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { cases } from "../harness/night.ts";
import * as Gateway from "./gateway.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { allOf, onChain, random, storing, wrongIn } from "./store.ts";
import { inMemory, it, noting, over, poll } from "./unit.ts";

const failure = (reason: TransportError.TransportError["reason"]) =>
  new TransportError.TransportError({ reason, message: "The node is away" });

/** The ways a node is away. */
const away: ReadonlyArray<Transport.Error> = [
  failure({ _tag: "Unreachable" }),
  failure({ _tag: "Timeout" }),
  failure({ _tag: "HttpStatus", status: 502, body: "" }),
  failure({ _tag: "MalformedResponse", body: "<html>" }),
  RpcError.fromWire({ code: 429, message: "Too many requests" }),
];

const retry = Schedule.spaced("1 second");

/**
 * A transport whose requests fail when `fails` says so. Every other time the node took the request,
 * and only its answer was lost.
 */
const failing = (
  inner: Transport.Transport["Service"],
  fails: (method: string, params: ReadonlyArray<unknown>) => Transport.Error | undefined,
) => {
  let count = 0;
  return Transport.Transport.of({
    request: (method, params) =>
      Effect.suspend(() => {
        const error = fails(method, params as ReadonlyArray<unknown>);
        if (error === undefined) return inner.request(method, params);
        return count++ % 2 === 0
          ? Effect.andThen(inner.request(method, params), Effect.fail(error))
          : Effect.fail(error);
      }),
  });
};

describe("retry, over a node that goes away and comes back while blocks and reorgs come", () => {
  /** What one stream of a chain says is wrong with it, after a minute of such a node. */
  const run = (
    seed: number,
    through: "http" | "socket",
    follow: () => {
      readonly stream: Stream.Stream<unknown, unknown, Transport.Transport>;
      readonly wrong: (node: MockNode.MockNode) => ReadonlyArray<string>;
    },
  ) =>
    Effect.gen(function* () {
      const draw = random(seed);
      const gateway = Gateway.make([0, 1, 2], draw);
      const mine = (blocks: number, depth?: number) =>
        gateway.mine(
          Array.from({ length: blocks }, () => (draw() < 0.7 ? 1 : 0)),
          depth,
        );
      mine(40);
      let isDown = false;
      let isOver = false;
      const { stream, wrong } = follow();
      return yield* Effect.gen(function* () {
        const node = failing(yield* Transport.Transport, () =>
          !isOver && (isDown || draw() < 0.03) ? away[Math.floor(draw() * away.length)] : undefined,
        );
        const fiber = yield* stream.pipe(
          Stream.runDrain,
          Effect.provideService(Transport.Transport, node),
          Effect.forkChild,
        );
        gateway.connect();
        for (let second = 0; second < 60; second++) {
          isDown = isDown ? draw() < 0.7 : draw() < 0.1;
          // no reorg goes below the first block that `Block.watch` gives
          if (second > 9 && draw() < 0.06) {
            const depth = 1 + Math.floor(draw() * 4);
            mine(depth, depth);
          }
          mine(Math.floor(draw() * 3));
          gateway.push();
          yield* poll;
        }
        isOver = true;
        for (let second = 0; second < 22; second++) {
          gateway.catchUp();
          gateway.push();
          yield* poll;
          mine(2);
        }
        gateway.catchUp();
        gateway.push();
        for (let second = 0; second < 5; second++) yield* poll;
        const ended = fiber.pollUnsafe();
        yield* Fiber.interrupt(fiber);
        return ended === undefined ? wrong(gateway.first) : [`ended: ${String(ended)}`];
      }).pipe(
        Effect.provide(gateway[through] as Layer.Layer<Transport.Transport>),
        Effect.provideService(Block.Interval, "1 second"),
      );
    });

  const watching = (source: Ev.Source) => () => {
    const seen: Array<Ev.Of<typeof Transfer>> = [];
    return {
      stream: Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n, retry }).pipe(
        Stream.provideService(Ev.Source, source),
        Stream.tap((event) => Effect.sync(() => seen.push(event))),
      ),
      wrong: (node: MockNode.MockNode) => wrongIn(seen, allOf(node)),
    };
  };

  /** The store takes something out only when a page says that it replaces it. */
  const saving = () => {
    const store = storing();
    return {
      stream: Ev.pages(Transfer, { address: MockNode.token, fromBlock: 0n, retry }).pipe(
        Stream.tap((page) => Effect.sync(() => store.save(page))),
      ),
      wrong: (node: MockNode.MockNode) =>
        store.logs().join() === onChain(node).join() ? [] : ["the store is not the chain"],
    };
  };

  /**
   * Each block follows one that was given: there is no gap. One comes again only when a node that is
   * late to a reorg shows the chain of before.
   */
  const blocks = () => {
    const seen: Array<Block.Head> = [];
    return {
      stream: Block.watch.pipe(
        Stream.provideService(Block.Retry, retry),
        Stream.tap((head) => Effect.sync(() => seen.push(head))),
      ),
      wrong: (node: MockNode.MockNode) => {
        const known = new Set([seen[0]!.parentHash]);
        const wrong = seen.flatMap((head, index) => {
          const isRight = known.has(head.parentHash) && head.hash !== seen[index - 1]?.hash;
          known.add(head.hash);
          return isRight ? [] : [`block ${head.number}`];
        });
        return seen.at(-1)!.hash === node.chain.at().hash ? wrong : [...wrong, "not at the head"];
      },
    };
  };

  it.effect.each([
    { name: "Ev.watch by Ev.polling", follow: watching(Ev.polling), through: "http" },
    { name: "Ev.watch by Ev.filter", follow: watching(Ev.filter), through: "http" },
    { name: "Ev.watch by Ev.subscription", follow: watching(Ev.subscription), through: "socket" },
    { name: "Ev.pages", follow: saving, through: "http" },
    { name: "Block.watch", follow: blocks, through: "http" },
    { name: "Block.watch, pushed", follow: blocks, through: "socket" },
  ] as const)("$name: misses nothing, and gives nothing twice", ({ follow, through }) =>
    Effect.gen(function* () {
      const bad: Array<string> = [];
      for (let seed = 1; seed <= cases({ day: 12, night: 200 }); seed++) {
        const wrong = yield* run(seed, through, follow).pipe(inMemory);
        if (wrong.length > 0) bad.push(`seed ${seed}: ${wrong.slice(0, 3).join(", ")}`);
      }
      assert.deepStrictEqual(bad, []);
    }),
  );
});

describe("retry", () => {
  type Any = Stream.Stream<unknown, Transport.Error | Ev.Replaced | Abi.Error, Transport.Transport>;
  const streams: ReadonlyArray<{ readonly name: string; readonly stream: Any }> = [
    { name: "Block.watch", stream: Block.watch },
    { name: "Ev.pages", stream: Ev.pages(Transfer, { fromBlock: 0n }) },
    ...[Ev.polling, Ev.filter, Ev.subscription].map((source, index) => ({
      name: `Ev.watch, source ${index}`,
      stream: Ev.watch(Transfer, { fromBlock: 0n }).pipe(Stream.provideService(Ev.Source, source)),
    })),
  ];

  it.effect.each(streams)("$name: asks as often as the schedule says, then fails", ({ stream }) =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      let asked = 0;
      const down = failing(node.transport, () => {
        asked++;
        return away[0];
      });
      const ended = yield* stream.pipe(
        Stream.provideService(
          Block.Retry,
          Schedule.max([Schedule.spaced("1 second"), Schedule.recurs(3)]),
        ),
        Stream.runDrain,
        Effect.flip,
        over({ transport: down } as never),
        Effect.forkChild,
      );
      for (let second = 0; second < 5; second++) yield* poll;
      assert.strictEqual((yield* Fiber.join(ended))._tag, "TransportError");
      // once, then three times more: no pause is counted twice
      assert.strictEqual(asked, 4);
    }),
  );

  it.effect.each(streams)("$name: fails at once with what no pause changes", ({ stream }) =>
    Effect.gen(function* () {
      for (const error of [
        failure({ _tag: "Closed" }),
        failure({ _tag: "WrongChain", expected: 1, actual: 2 }),
        failure({ _tag: "HttpStatus", status: 401, body: "" }),
        failure({ _tag: "HttpStatus", status: 403, body: "" }),
        // the method is not there: said by JSON-RPC, by a node and by a wallet
        ...[-32601, -32004, 4200].map((code) => RpcError.fromWire({ code, message: "No" })),
        // a key that is refused, in words of JSON-RPC
        RpcError.fromWire({ code: -32000, message: "No" }, { status: 401 }),
      ]) {
        const node = failing(MockNode.make({ length: 3 }).transport, () => error);
        const ended = yield* stream.pipe(
          Stream.provideService(Block.Retry, retry),
          Stream.runDrain,
          Effect.flip,
          over({ transport: node } as never),
        );
        assert.strictEqual(ended, error);
      }
    }),
  );

  it.effect("does not ask again when the chain is another one", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 300 });
      const after = [240, 260, 280, 299].map((block) => ({
        toBlock: BigInt(block),
        hash: MockNode.make({ length: 1 }).chain.at(0).hash,
      }));
      const error = yield* Ev.pages(Transfer, { after, retry }).pipe(
        Stream.runDrain,
        Effect.flip,
        over(node),
      );
      assert.strictEqual(error._tag, "EvReplaced");
    }),
  );

  it.effect("starts at the block after the one that was the latest, however late it is read", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 5 });
      let isDown = false;
      const transport = failing(node.transport, (method) =>
        isDown && method === "eth_getLogs" ? away[0] : undefined,
      );
      yield* Effect.gen(function* () {
        const events = yield* noting(Ev.watch(Transfer, { address: MockNode.token, retry }));
        const pages = yield* noting(Ev.pages(Transfer, { address: MockNode.token, retry }));
        yield* poll;
        isDown = true;
        for (let block = 0; block < 4; block++) {
          node.emit();
          yield* poll;
        }
        isDown = false;
        yield* poll;
        yield* poll;
        assert.deepStrictEqual(events.seen.map(told), ["+1@5", "+2@6", "+3@7", "+4@8"]);
        assert.deepStrictEqual(pages.seen.flatMap((page) => page.events).map(told), [
          "+1@5",
          "+2@6",
          "+3@7",
          "+4@8",
        ]);
        assert.strictEqual(pages.seen[0]!.fromBlock, 5n);
      }).pipe(over({ transport } as never));
    }),
  );

  it.effect.each<{ readonly name: string; readonly stream: Any }>([
    { name: "Ev.pages", stream: Ev.pages(Transfer, { fromBlock: 0n, retry }) },
    {
      name: "Ev.watch",
      stream: Ev.watch(Transfer, { fromBlock: 0n, retry }).pipe(
        Stream.provideService(Ev.Source, Ev.polling),
      ),
    },
  ])("$name: asks for half the blocks after a node ran out of time over them", ({ stream }) =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 1000 });
      node.emit();
      const spans: Array<number> = [];
      const transport = failing(node.transport, (method, [filter]) => {
        const { fromBlock, toBlock } = filter as Record<string, string>;
        if (method !== "eth_getLogs" || fromBlock === undefined) return undefined;
        const span = Number(toBlock) - Number(fromBlock) + 1;
        spans.push(span);
        return span > 300 ? away[1] : undefined;
      });
      yield* Effect.gen(function* () {
        const { fiber } = yield* noting(stream);
        for (let second = 0; second < 10; second++) yield* poll;
        assert.isUndefined(fiber.pollUnsafe());
        assert.deepStrictEqual(spans.slice(0, 3), [985, 492, 246]);
        assert.isTrue(spans.slice(2).every((span) => span <= 300 || span < 492));
      }).pipe(over({ transport } as never));
    }),
  );

  it.effect("is of one watcher: another one of the same blocks fails", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      let isDown = false;
      const transport = failing(node.transport, () => (isDown ? away[0] : undefined));
      yield* Effect.gen(function* () {
        const patient = yield* noting(Block.watch.pipe(Stream.provideService(Block.Retry, retry)));
        const other = yield* noting(Block.watch);
        yield* poll;
        isDown = true;
        yield* poll;
        assert.isDefined(other.fiber.pollUnsafe());
        for (let block = 0; block < 3; block++) node.emit();
        isDown = false;
        yield* poll;
        yield* poll;
        assert.deepStrictEqual(
          patient.seen.map(({ number }) => number),
          [2n, 3n, 4n, 5n],
        );
      }).pipe(over({ transport } as never));
    }),
  );

  it.effect("leaves Block.refresh its own pauses: each failure is given", () =>
    Effect.gen(function* () {
      const transport = failing(MockNode.make().transport, () => away[0]);
      const { seen } = yield* noting(Block.refresh(() => Effect.void)).pipe(
        Effect.provideService(Block.Retry, Schedule.forever),
        over({ transport } as never),
      );
      for (let second = 0; second < 8; second++) yield* poll;
      assert.deepStrictEqual(
        seen.map((result) => result._tag),
        ["Failure", "Failure", "Failure", "Failure"],
      );
    }),
  );
});
