import { assert, describe } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";
import { TestClock } from "effect/testing";
import { reading } from "../../src/events/reading.ts";
import { Block, Ev, RpcError, Transport } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { cases } from "../harness/night.ts";
import * as MockNode from "./mockNode.ts";
import { onChain, random, storing } from "./store.ts";
import { it, noting, over, poll, until } from "./unit.ts";

type Page = Ev.Page<typeof Transfer>;

const pages = (options: Ev.PagesOptions<typeof Transfer>) =>
  Ev.pages(Transfer, { address: MockNode.token, fromBlock: 0n, ...options });

const through = (transport: Transport.Transport["Service"]) => over({ transport } as never);

/** Polls until the store ends at the head of the chain. */
const caughtUp = (node: MockNode.MockNode, store: ReturnType<typeof storing>) =>
  Effect.gen(function* () {
    for (let polls = 0; polls < 60; polls++) {
      if (store.ends().at(-1)?.hash === node.chain.at().hash) return;
      yield* poll;
    }
    assert.fail(`the pages end at ${store.ends().at(-1)?.toBlock}`);
  });

/**
 * One URL with three nodes behind it, the last of them two blocks behind the first. Which one
 * answers a request is drawn. One that is behind gives the logs it has of a range, and no error.
 */
const balanced = (node: MockNode.MockNode, draw: () => number, apart: () => boolean) =>
  Transport.Transport.of({
    request: (method, params) =>
      Effect.suspend((): Effect.Effect<unknown, Transport.Error> => {
        const head = Number(node.chain.at().number) - (apart() ? Math.floor(draw() * 3) : 0);
        const hex = `0x${head.toString(16)}`;
        const [what] = params as ReadonlyArray<any>;
        const send = (first: unknown) =>
          node.transport.request(method, [
            first,
            ...(params as ReadonlyArray<unknown>).slice(1),
          ] as never);
        if (method === "eth_getBlockByNumber") {
          if (what === "latest") return send(hex);
          return Number(what) > head ? Effect.succeed(null) : send(what);
        }
        const isAhead = (hash: string) =>
          Number(BigInt(`0x${hash.slice(4)}`)) > head && hash.startsWith("0x");
        if (method === "eth_getBlockByHash") {
          return isAhead(what) ? Effect.succeed(null) : send(what);
        }
        const { blockHash, fromBlock, toBlock } = what as Record<string, string | undefined>;
        if (blockHash !== undefined) {
          return isAhead(blockHash)
            ? Effect.fail(RpcError.fromWire({ code: -32000, message: "header not found" }))
            : send(what);
        }
        if (Number(fromBlock) > head) return Effect.succeed([]);
        return Number(toBlock) > head ? send({ ...what, toBlock: hex }) : send(what);
      }),
  });

describe("the pages are tied to each other", () => {
  it.effect("a reorg between two pages of the past is found by the next one", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 1 });
      for (let block = 1; block <= 40; block++) node.emit();
      const store = storing();
      yield* Effect.gen(function* () {
        const seen: Array<string> = [];
        yield* pages({ maxRange: 10 }).pipe(
          Stream.runForEach((page) =>
            Effect.sync(() => {
              seen.push(`${page.fromBlock}..${page.toBlock}`);
              store.save(page);
              // blocks 17 to 40 are replaced once the page that ends with block 19 is saved
              if (seen.length !== 2) return;
              node.reorg(24, 0);
              for (let block = 17; block <= 41; block++) node.emit();
            }),
          ),
          Effect.forkChild,
        );
        yield* caughtUp(node, store);
        assert.deepStrictEqual(store.logs(), onChain(node));
        // the page after it does not follow it: it is read again, by the hash of its blocks
        assert.deepStrictEqual(seen.slice(0, 4), ["0..9", "10..19", "10..19", "20..29"]);
      }).pipe(over(node));
    }),
  );

  it.effect("reorgs at any moment of a backfill leave no log of a dead chain, and lose none", () =>
    Effect.gen(function* () {
      for (let seed = 1; seed <= cases({ day: 100, night: 1_000 }); seed++) {
        const draw = random(seed);
        const node = MockNode.make({ length: 1 });
        const length = 20 + Math.floor(draw() * 20);
        for (let block = 1; block <= length; block++) node.emit(draw() < 0.7 ? 1 : 0);
        node.limits.orphans = draw() < 0.5;
        // One reorg, 2 to 12 blocks deep, before or after the answer to one of the requests.
        let left = Math.floor(draw() * 30);
        const change = () => {
          if (left-- !== 0) return;
          const depth = 2 + Math.floor(draw() * 11);
          node.reorg(depth, 0);
          for (let block = 0; block <= depth; block++) node.emit(draw() < 0.7 ? 1 : 0);
        };
        const isLate = draw() < 0.5;
        const changing = Transport.Transport.of({
          request: (method, params) =>
            Effect.gen(function* () {
              if (!isLate) change();
              const answer = yield* node.transport.request(method, params);
              if (isLate) change();
              yield* Effect.yieldNow;
              return answer;
            }) as never,
        });
        const store = storing();
        yield* Effect.gen(function* () {
          const reading = yield* pages({ maxRange: 2 + Math.floor(draw() * 5) }).pipe(
            Stream.runForEach((page) => Effect.sync(() => store.save(page))),
            Effect.forkChild,
          );
          yield* caughtUp(node, store);
          // a request that was not made is no reorg that was missed
          node.emit();
          yield* poll;
          yield* caughtUp(node, store);
          assert.deepStrictEqual(store.logs(), onChain(node), `seed ${seed}`);
          yield* Fiber.interrupt(reading);
        }).pipe(through(changing));
      }
    }),
  );

  it.effect("nodes a few blocks apart behind one URL lose no log, and end no stream", () =>
    Effect.gen(function* () {
      for (let seed = 1; seed <= cases({ day: 20, night: 300 }); seed++) {
        const draw = random(seed);
        const node = MockNode.make({ length: 1 });
        for (let block = 1; block <= 20; block++) node.emit();
        const store = storing();
        let apart = true;
        yield* Effect.gen(function* () {
          const reading = yield* pages({}).pipe(
            Stream.runForEach((page) =>
              Effect.andThen(
                Effect.sync(() => store.save(page)),
                // a save takes up to twelve blocks
                draw() < 0.5 ? Effect.sleep(Math.floor(draw() * 6000)) : Effect.void,
              ),
            ),
            Effect.forkChild,
          );
          for (let second = 0; second < 30; second++) {
            node.emit();
            node.emit();
            yield* poll;
            assert.isUndefined(reading.pollUnsafe(), `seed ${seed} ended`);
          }
          // no more block comes: the nodes that are behind catch up
          apart = false;
          yield* caughtUp(node, store);
          assert.deepStrictEqual(store.logs(), onChain(node), `seed ${seed}`);
          yield* Fiber.interrupt(reading);
        }).pipe(through(balanced(node, draw, () => apart)));
      }
    }),
  );

  it.effect("a page that ends on a block no other node has is read again, with no new head", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 41 });
      const other = MockNode.make({ length: 41 });
      other.reorg(40);
      let asked = 0;
      // one URL, two nodes: the one that is asked for block 9 the first time is on another fork
      const split = Transport.Transport.of({
        request: (method, params) =>
          (method === "eth_getBlockByNumber" && params[0 as never] === "0x9" && asked++ === 0
            ? other
            : node
          ).transport.request(method, params),
      });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({ maxRange: 10, toBlock: 29n }));
        yield* has(4);
        assert.deepStrictEqual(
          seen.map((page) => page.fromBlock),
          [0n, 1n, 11n, 21n],
        );
        assert.strictEqual(seen[1]!.hash, node.chain.at(10).hash);
        assert.strictEqual(node.called("eth_getBlockByNumber").at(0)?.[0], "latest");
      }).pipe(through(split));
    }),
  );

  it.effect("a range holds no log of a node that is still on the chain of before", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 1 });
      for (let block = 1; block <= 48; block++) node.emit();
      const range = { address: MockNode.token, fromBlock: "0x14", toBlock: "0x1d" };
      const before = node.answer("eth_getLogs", [range]);
      // blocks 25 to 48 are replaced, and one node behind the URL does not know
      node.reorg(24, 0);
      for (let block = 25; block <= 49; block++) node.emit();
      let asked = 0;
      const split = Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => {
            const [filter] = params as ReadonlyArray<{ readonly toBlock?: string }>;
            return method === "eth_getLogs" && filter!.toBlock === "0x1d" && asked++ === 0
              ? Effect.succeed(before)
              : node.transport.request(method, params);
          }) as never,
      });
      const store = storing();
      yield* Effect.gen(function* () {
        const reading = yield* pages({ maxRange: 10 }).pipe(
          Stream.runForEach((page) => Effect.sync(() => store.save(page))),
          Effect.forkChild,
        );
        yield* poll;
        node.emit();
        yield* caughtUp(node, store);
        assert.strictEqual(asked, 2);
        assert.deepStrictEqual(store.logs(), onChain(node));
        yield* Fiber.interrupt(reading);
      }).pipe(through(split));
    }),
  );

  it.effect("the hash of a range is of the chain its logs are of, or of the one before", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 1 });
      // the last block of each range has no log, so none names it
      for (let block = 1; block <= 40; block++) node.emit(block % 10 === 9 ? 0 : 1);
      let isReplaced = false;
      const changing = Transport.Transport.of({
        request: (method, params) =>
          Effect.gen(function* () {
            const answer = yield* node.transport.request(method, params);
            const [filter] = params as ReadonlyArray<{ readonly toBlock?: string }>;
            if (method === "eth_getLogs" && filter!.toBlock === "0x13" && !isReplaced) {
              isReplaced = true;
              // blocks 15 to 40 are replaced just after the logs of 10 to 19 were read
              node.reorg(26, 0);
              for (let block = 15; block <= 41; block++) node.emit();
            }
            return answer;
          }) as never,
      });
      const store = storing();
      yield* Effect.gen(function* () {
        const reading = yield* pages({ maxRange: 10 }).pipe(
          Stream.runForEach((page) => Effect.sync(() => store.save(page))),
          Effect.forkChild,
        );
        yield* caughtUp(node, store);
        assert.deepStrictEqual(store.logs(), onChain(node));
        yield* Fiber.interrupt(reading);
      }).pipe(through(changing));
    }),
  );

  it.effect("a program that is late is given no page of two chains, nor a range of a new one", () =>
    Effect.gen(function* () {
      for (const isSeen of [true, false]) {
        const node = MockNode.make({ length: 101 });
        const seen: Array<Page> = [];
        yield* Effect.gen(function* () {
          const reading = yield* pages({ fromBlock: 90n }).pipe(
            Stream.runForEach((page) =>
              Effect.andThen(
                Effect.sync(() => seen.push(page)),
                Effect.suspend(() => Effect.sleep(seen.length === 1 ? "5500 millis" : 0)),
              ),
            ),
            Effect.forkChild,
          );
          yield* until(() => seen.length === 1);
          for (let block = 101; block <= 140; block++) node.emit(block === 132 ? 0 : 1);
          yield* poll;
          yield* poll;
          yield* poll;
          const before = node.called("eth_getLogs").length;
          const change = Effect.sync(() => {
            node.reorg(20, 0);
            for (let block = 121; block <= 141; block++) node.emit(block === 132 ? 0 : 1);
          });
          // the new chain is seen while the program saves, or its logs are read before its blocks
          if (isSeen) yield* change;
          yield* poll;
          yield* poll;
          if (!isSeen) yield* change;
          yield* TestClock.adjust("500 millis");
          for (let polls = 0; polls < 5; polls++) yield* poll;
          assert.strictEqual(seen.at(-1)!.hash, node.chain.at(141).hash);
          for (const { events, hash, toBlock } of seen) {
            const fork = hash === node.chain.at(Number(toBlock)).hash;
            for (const { log } of events) {
              const isNew = log.blockHash === node.chain.at(Number(log.blockNumber)).hash;
              assert.isTrue(isNew === fork || log.blockNumber <= 120n, `page to ${toBlock}`);
            }
          }
          const ranges = node.called("eth_getLogs").slice(before);
          assert.strictEqual(
            ranges.some(([filter]) => "fromBlock" in (filter as object)),
            !isSeen,
          );
          yield* Fiber.interrupt(reading);
        }).pipe(over(node));
      }
    }),
  );

  it.effect("what a deep reorg replaced is read by hash, and a range by number again later", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 101 });
      const ranges = () =>
        node.called("eth_getLogs").flatMap(([filter]) => {
          const { fromBlock, toBlock } = filter as Record<string, string | undefined>;
          return fromBlock === undefined ? [] : [`${Number(fromBlock)}..${Number(toBlock)}`];
        });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({}));
        const ended = (block: bigint) => until(() => seen.at(-1)?.toBlock === block);
        yield* has(2);
        node.reorg(30);
        node.emit();
        yield* poll;
        yield* ended(101n);
        // from the block after the first one, which stands, up to 64 before the head
        assert.deepStrictEqual(ranges(), ["0..84", "1..37"]);
        for (let block = 102; block <= 118; block++) {
          node.emit();
          yield* poll;
        }
        // thirty blocks at once, seventeen blocks after the reorg
        for (let block = 119; block <= 148; block++) node.emit();
        yield* poll;
        yield* ended(148n);
        assert.deepStrictEqual(ranges(), ["0..84", "1..37", "119..132"]);
      }).pipe(over(node));
    }),
  );

  it.effect("a range that ends on a block with no log is held to the blocks the heads showed", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 101 });
      const store = storing();
      const logsTo114: Array<unknown> = [];
      const transport = Transport.Transport.of({
        request: (method, params) => {
          const [filter] = params as ReadonlyArray<{ readonly toBlock?: string }>;
          const isRange = method === "eth_getLogs" && filter?.toBlock === "0x72";
          // the first time, by a node that has not seen the reorg
          return isRange && logsTo114.length > 0
            ? Effect.succeed(logsTo114.splice(0))
            : node.transport.request(method, params);
        },
      });
      yield* Effect.gen(function* () {
        yield* noting(
          pages({ fromBlock: 100n }).pipe(
            Stream.tap((page) => Effect.sync(() => store.save(page))),
            // the program takes the time of all the blocks below to save its first page
            Stream.tap((page) => Effect.sleep(page.toBlock === 100n ? "4500 millis" : 0)),
          ),
        );
        yield* until(() => store.ends().length === 1);
        for (let block = 101; block <= 110; block++) node.emit();
        yield* poll;
        const range = { address: MockNode.token, fromBlock: "0x65", toBlock: "0x6e" };
        logsTo114.push(...(node.answer("eth_getLogs", [range]) as ReadonlyArray<unknown>));
        node.reorg(5, 0);
        for (let block = 106; block <= 130; block++) node.emit(block === 114 ? 0 : 1);
        for (let polls = 0; polls < 4; polls++) yield* poll;
        assert.deepStrictEqual(logsTo114, []);
        // the range was not given: it is read again with the next block
        assert.strictEqual(store.ends().length, 1);
        node.emit();
        yield* caughtUp(node, store);
        assert.deepStrictEqual(store.logs(), onChain(node));
      }).pipe(through(transport));
    }),
  );

  it.effect("heads that start over further ahead are read by hash as after a reorg", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 101 });
      const store = storing();
      // no node gives the block before the head, however often it is asked for
      let missing: string | undefined;
      const transport = Transport.Transport.of({
        request: (method, params) => {
          const [block] = params as ReadonlyArray<unknown>;
          return missing !== undefined && (block === "0x74" || block === missing)
            ? Effect.succeed(null)
            : node.transport.request(method, params);
        },
      });
      yield* Effect.gen(function* () {
        yield* noting(
          pages({ fromBlock: 100n }).pipe(
            Stream.tap((page) => Effect.sync(() => store.save(page))),
            Stream.tap((page) => Effect.sleep(page.toBlock === 100n ? "6500 millis" : 0)),
          ),
        );
        yield* until(() => store.ends().length === 1);
        for (let block = 101; block <= 117; block++) node.emit();
        missing = node.chain.at(116).hash;
        for (let second = 0; second < 4; second++) yield* poll;
        missing = undefined;
        for (let block = 118; block <= 130; block++) node.emit();
        yield* poll;
        yield* caughtUp(node, store);
        const asked = node.called("eth_getLogs").map(([filter]) => filter as object);
        assert.isTrue(asked.every((filter) => "blockHash" in filter));
        assert.deepStrictEqual(store.logs(), onChain(node));
      }).pipe(through(transport));
    }),
  );

  it.effect("two reorgs in a row lose no log when a node is late to the first one", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 76 });
      const store = storing();
      // what a node says that is still on the chain of before the first reorg
      const late = new Map<unknown, unknown>();
      const transport = Transport.Transport.of({
        request: (method, params) => {
          const [block] = params as ReadonlyArray<unknown>;
          return method !== "eth_getLogs" && late.has(block)
            ? Effect.succeed(late.get(block))
            : node.transport.request(method, params);
        },
      });
      yield* Effect.gen(function* () {
        yield* noting(pages({}).pipe(Stream.tap((page) => Effect.sync(() => store.save(page)))));
        for (const transfers of [0, 1, 1, 0]) {
          node.emit(transfers);
          yield* poll;
        }
        yield* caughtUp(node, store);
        const old = node.chain.wireAt(79);
        node.reorg(3, 0);
        for (const transfers of [1, 1, 0, 0, 0]) node.emit(transfers);
        late.set("0x4f", old).set(node.chain.wireAt(77).hash, null);
        yield* poll;
        late.clear();
        // from a block of the chain that no page is of
        node.reorg(3, 0);
        for (let block = 79; block <= 83; block++) node.emit(0);
        yield* caughtUp(node, store);
        assert.deepStrictEqual(store.logs(), onChain(node));
      }).pipe(through(transport));
    }),
  );

  it.effect("a reorg that goes back before the first page starts again at the first page", () =>
    Effect.gen(function* () {
      for (const isResumed of [false, true]) {
        const node = MockNode.make({ length: 4 });
        // a run before this one saved the page of block 5
        node.emit();
        node.emit();
        const after = isResumed ? [{ toBlock: 5n, hash: node.chain.at(5).hash }] : [];
        // the head this run starts with is block 2: the heads that follow it are remembered
        let shown = 2;
        const catchingUp = Transport.Transport.of({
          request: (method, params) =>
            node.transport.request(
              method,
              (method === "eth_getBlockByNumber" && params[0 as never] === "latest" && shown < 6
                ? [`0x${shown.toString(16)}`, false]
                : params) as never,
            ),
        });
        yield* Effect.gen(function* () {
          const { seen, has } = yield* noting(pages({ fromBlock: 5n, after }));
          yield* poll;
          for (; shown < 5; shown++) yield* poll;
          node.emit();
          shown = 6;
          yield* poll;
          yield* poll;
          const given = seen.length;
          assert.strictEqual(seen.at(-1)!.toBlock, 6n);
          // blocks 4 to 6 are replaced: block 4 is before the first page
          node.reorg(3);
          node.emit();
          yield* poll;
          yield* has(given + 1);
          const last = seen.at(-1)!;
          assert.deepStrictEqual([last.fromBlock, last.toBlock], [5n, 7n]);
        }).pipe(through(catchingUp));
      }
    }),
  );

  it.effect("a range ends sixteen blocks before the head", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 101 });
      yield* pages({}).pipe(Stream.take(2), Stream.runDrain, over(node));
      const asked = node.called("eth_getLogs").map(([filter]) => filter as Record<string, string>);
      assert.deepStrictEqual(
        asked.flatMap(({ toBlock }) => (toBlock === undefined ? [] : [Number(toBlock)])),
        [84],
      );
      assert.strictEqual(asked.length, 17);
    }),
  );

  it.effect("a long backfill asks for its first block once, and nothing more", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 1001 });
      yield* pages({ maxRange: 100 }).pipe(Stream.take(7), Stream.runDrain, over(node));
      const asked = node.called("eth_getBlockByNumber").flatMap(([block]) => {
        return block === "latest" ? [] : [Number(block)];
      });
      assert.deepStrictEqual(asked, [99, 0, 199, 299, 399, 499, 599, 699]);
    }),
  );
});

describe("Ev.pages on a node that does not have the pages it was given", () => {
  /** A store of pages of one block, filled from a node. */
  const filled = (node: MockNode.MockNode, blocks: ReadonlyArray<number>) =>
    blocks.map((block): Ev.Cursor => ({
      toBlock: BigInt(block),
      hash: node.chain.at(block).hash,
    }));
  const upTo = (last: number, count: number) =>
    Array.from({ length: count }, (_, index) => last - count + 1 + index);

  it.effect("waits for it to catch up, and gives nothing twice", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 1000 });
      const after = filled(node, upTo(935, 64));
      let lag = 70;
      const behind = Transport.Transport.of({
        request: (method, [block, ...rest]: any) =>
          Effect.suspend(() => {
            const head = Number(node.chain.at().number) - lag;
            if (method !== "eth_getBlockByNumber") {
              return node.transport.request(method, [block, ...rest] as never);
            }
            if (block !== "latest" && Number(block) > head) return Effect.succeed(null);
            const asked = block === "latest" ? `0x${head.toString(16)}` : block;
            return node.transport.request(method, [asked, ...rest] as never);
          }) as never,
      });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({ after, confirmations: 64 }));
        for (let second = 0; second < 20; second++) {
          lag -= 3;
          yield* poll;
        }
        assert.deepStrictEqual(seen, []);
        lag = 0;
        yield* poll;
        node.emit(0);
        for (let second = 0; second < 5; second++) yield* poll;
        yield* has(1);
        assert.deepStrictEqual(
          seen.map((page) => [page.fromBlock, page.toBlock]),
          [[936n, 936n]],
        );
      }).pipe(through(behind));
    }),
  );

  it.effect("fails after a minute when it is a chain that started again", () =>
    Effect.gen(function* () {
      const after = filled(MockNode.make({ length: 201 }), upTo(200, 64));
      const node = MockNode.make({ length: 21 });
      const reading = yield* pages({ after }).pipe(
        Stream.runCollect,
        Effect.flip,
        over(node),
        Effect.forkChild,
      );
      yield* poll;
      yield* TestClock.adjust("58 seconds");
      assert.isUndefined(reading.pollUnsafe());
      yield* TestClock.adjust("3 seconds");
      const error = yield* Fiber.join(reading);
      assert.strictEqual(error._tag, "TransportError");
      assert.strictEqual(
        error.message,
        "The node is at block 20, and the last page saved ends at block 200: it is behind, or it is another chain",
      );
    }),
  );

  const replaced =
    "None of the pages saved is on this chain any more: it is another chain, or a reorg deeper than the pages follow. What was saved before them may be wrong too: start again from an empty store";

  it.effect("fails when none of the pages is on the chain, and more was saved before them", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 300 });
      const latest = filled(node, upTo(200, 64));
      // what an indexer saved of a past read at once, then of a few blocks
      const few = filled(node, [184, 200, 201]);
      const deep = filled(node, [200, 201]);
      node.reorg(200);
      for (const options of [
        { after: latest },
        { after: few },
        { after: deep, confirmations: 32 },
        { after: deep, confirmations: "finalized" },
      ] as const) {
        const error = yield* pages(options).pipe(Stream.runCollect, Effect.flip, over(node));
        assert.deepStrictEqual([error._tag, error.message], ["EvReplaced", replaced]);
      }
      assert.deepStrictEqual(node.called("eth_getLogs"), []);
    }),
  );

  it.effect("says at once that a node started again as another chain", () =>
    Effect.gen(function* () {
      const before = MockNode.make({ length: 400 });
      const after = filled(before, [100, 300, 316, 317]);
      const node = MockNode.make({ length: 151 });
      node.reorg(150);
      // no time passes: the node has no block 317, and another one at 100
      const error = yield* pages({ after }).pipe(Stream.runCollect, Effect.flip, over(node));
      assert.deepStrictEqual([error._tag, error.message], ["EvReplaced", replaced]);
    }),
  );

  it.effect("reads all again, from the first block, when a short chain started again", () =>
    Effect.gen(function* () {
      const before = MockNode.make({ length: 1 });
      const store = storing();
      const run = (node: MockNode.MockNode) =>
        pages({ after: store.ends() }).pipe(
          Stream.tap((page) => Effect.sync(() => store.save(page))),
          Stream.takeUntil((page) => page.toBlock === page.head),
          Stream.runDrain,
          over(node),
        );
      for (let block = 0; block < 9; block++) {
        before.emit();
        yield* run(before);
      }
      const node = MockNode.make({ length: 3 });
      node.reorg(2);
      node.emit();
      yield* run(node);
      assert.deepStrictEqual(store.logs(), onChain(node));
    }),
  );

  it.effect.each([
    ["a reorg of the blocks just read", 20, 0, 21],
    ["a reorg deeper than the pages", 70, 80, 71],
    ["another chain, longer", 399, 0, 500],
    ["another chain, longer, after many pages", 479, 80, 600],
    ["another chain, shorter", 479, 80, 5],
  ] as const)(
    "the ends of the last page saved are enough to go on: %s",
    ([, depth, blocks, more]) =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 400 });
        const store = storing();
        const run = Effect.fnUntraced(function* () {
          const running = yield* noting(
            pages({ fromBlock: 1n, after: store.ends(), maxRange: 200 }).pipe(
              Stream.tap((page) => Effect.sync(() => store.save(page))),
            ),
          );
          yield* caughtUp(node, store);
          return running;
        });
        yield* Effect.gen(function* () {
          const one = yield* run();
          for (let block = 0; block < blocks; block++) {
            node.emit();
            yield* poll;
          }
          yield* caughtUp(node, store);
          yield* one.stop;
          const ends = store.ends();
          // the first block that was read, then the ends of the last pages
          assert.deepStrictEqual(ends[0], { toBlock: 1n, hash: node.chain.at(1).hash });
          assert.isAtMost(ends.length, 64);
          const last = one.seen.at(-1)!;
          assert.deepStrictEqual(ends.at(-1), { toBlock: last.toBlock, hash: last.hash });

          node.reorg(depth, 0);
          for (let block = 0; block < more; block++) node.emit();
          const two = yield* run();
          yield* two.stop;
          assert.isTrue(two.seen[0]!.replaces);
          assert.deepStrictEqual(store.logs(), onChain(node));
        }).pipe(over(node));
      }),
  );

  /** Pages saved while a chain goes on, then slept through, with a reorg of the last blocks. */
  const slept = (depth: number, blocks: number) =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 21 });
      const store = storing();
      yield* Effect.gen(function* () {
        const { fiber } = yield* noting(
          pages({ fromBlock: 10n }).pipe(Stream.tap((page) => Effect.sync(() => store.save(page)))),
        );
        for (let block = 0; block < blocks; block++) {
          node.emit();
          yield* poll;
        }
        node.reorg(depth, 0);
        for (let block = 0; block < 400; block++) node.emit();
        for (let polls = 0; polls < 30; polls++) yield* poll;
        assert.isUndefined(fiber.pollUnsafe());
        assert.deepStrictEqual(store.logs(), onChain(node));
      }).pipe(over(node));
    });

  it.effect("reads all again when a reorg while it slept replaced each page it remembers", () =>
    Effect.gen(function* () {
      // more pages than are remembered: only the first block of all still stands
      yield* slept(80, 80);
      // and not even that one
      yield* slept(91, 80);
      yield* slept(14, 3);
    }),
  );

  it.effect("goes back 64 blocks from the one page it was given", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 300 });
      const start = (after: ReadonlyArray<Ev.Cursor>) =>
        pages({ after }).pipe(
          Stream.take(1),
          Stream.runCollect,
          Effect.map(([page]) => page!.fromBlock),
          over(node),
        );
      const all = filled(node, upTo(200, 80));
      node.reorg(163);
      // blocks 137 to 200 are replaced
      assert.strictEqual(yield* start(all.slice(-1)), 136n);
      assert.strictEqual(yield* start(all.slice(-4)), 133n);
      // of more pages than are remembered, the oldest is asked about too: block 121 stands
      assert.strictEqual(yield* start(all), 122n);
    }),
  );

  it.effect("says the ends of the ranges that stand, and none that a reorg replaced", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const names = { last: "the last ends at block", all: "none" };
        const ranges = yield* noting(
          reading(
            { address: MockNode.token, topics: [] },
            { fromBlock: 0n, most: undefined, after: [], names },
          ),
        );
        for (let block = 0; block < 20; block++) {
          node.emit();
          yield* poll;
        }
        yield* until(() => ranges.seen.at(-1)?.hash === node.chain.at().hash);
        node.reorg(5, 0);
        for (let block = 0; block < 6; block++) node.emit();
        yield* poll;
        yield* until(() => ranges.seen.at(-1)?.hash === node.chain.at().hash);
        yield* ranges.stop;
        const { ends } = ranges.seen.at(-1)!;
        // what is told to go on from is of this chain, lowest first, up to the last range
        assert.deepStrictEqual(
          ends.map(({ number, hash }) => ({ number, hash })),
          ends.map(({ number }) => ({ number, hash: node.chain.at(Number(number)).hash })),
        );
        assert.isAbove(ends.length, 10);
        assert.isTrue(ends.every(({ number }, at) => at === 0 || ends[at - 1]!.number < number));
      }).pipe(over(node));
    }),
  );

  it.effect("follows a reorg it sees to its first block, however many pages it replaced", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const store = storing();
      yield* Effect.gen(function* () {
        yield* pages({}).pipe(
          Stream.runForEach((page) => Effect.sync(() => store.save(page))),
          Effect.forkChild,
        );
        for (let block = 0; block < 100; block++) {
          node.emit();
          yield* poll;
        }
        yield* until(() => store.logs().length === 100);
        node.reorg(80, 0);
        for (let block = 0; block < 81; block++) node.emit();
        yield* caughtUp(node, store);
        assert.deepStrictEqual(store.logs(), onChain(node));
      }).pipe(over(node));
    }),
  );

  it.effect("reads again what was saved of a chain that one node was still on", () =>
    Effect.gen(function* () {
      const [before, node] = [MockNode.make({ length: 1 }), MockNode.make({ length: 1 })];
      for (let block = 1; block <= 20; block++) {
        before.emit();
        node.emit();
      }
      const store = storing();
      yield* pages({ toBlock: 5n }).pipe(
        Stream.runForEach((page) => Effect.sync(() => store.save(page))),
        over(before),
      );
      yield* pages({ after: store.ends(), toBlock: 20n, confirmations: 0 }).pipe(
        Stream.runForEach((page) => Effect.sync(() => store.save(page))),
        over(before),
      );
      const ends = [store.ends()[0]!, store.ends().at(-1)!];
      // the chain is another one from block 6 on, and it is shorter for a while
      node.reorg(15, 0);
      for (let block = 6; block <= 12; block++) node.emit(2);
      let isLate = true;
      const transport = Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => {
            // the first time, the last block that was saved is asked of a node that is late
            const isLast =
              method === "eth_getBlockByNumber" && (params as ReadonlyArray<unknown>)[0] === "0x14";
            const answers = isLast && isLate ? before : node;
            if (isLast) isLate = false;
            return answers.transport.request(method, params);
          }),
      });
      yield* Effect.gen(function* () {
        yield* pages({ after: ends }).pipe(
          Stream.runForEach((page) => Effect.sync(() => store.save(page))),
          Effect.forkChild,
        );
        yield* poll;
        node.emit(2);
        yield* poll;
        // a reorg among the blocks before the last one that was saved
        node.reorg(1, 0);
        for (let block = 13; block <= 25; block++) {
          node.emit(2);
          yield* poll;
        }
        yield* caughtUp(node, store);
        assert.deepStrictEqual(store.logs(), onChain(node));
      }).pipe(through(transport));
    }),
  );

  it.effect("a chain that goes on after it caught up is no reorg of what was saved", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 100 });
      const [end] = filled(node, [99]);
      // the head it is shown is of a node ten blocks behind
      let shown = 89;
      const behind = Transport.Transport.of({
        request: (method, params) =>
          node.transport.request(
            method,
            (method === "eth_getBlockByNumber" && params[0 as never] === "latest"
              ? [`0x${shown.toString(16)}`, false]
              : params) as never,
          ),
      });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({ after: [end!] }));
        for (; shown < 99; shown++) yield* poll;
        yield* poll;
        assert.deepStrictEqual(seen, []);
        // once for the page, and not again with each block below it. Then once as the latest block
        const asked = node.called("eth_getBlockByNumber").filter(([block]) => block === "0x63");
        assert.strictEqual(asked.length, 2);
        node.emit();
        shown = 100;
        yield* poll;
        yield* has(1);
        assert.deepStrictEqual(
          seen.map((page) => [page.fromBlock, page.toBlock]),
          [[100n, 100n]],
        );
      }).pipe(
        Effect.provideService(Transport.Transport, behind),
        Effect.provideService(Block.Interval, "1 second"),
      );
    }),
  );
});
