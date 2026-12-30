import { assert, describe } from "@effect/vitest";
import { Effect, Fiber, Option, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Block, Ev, RpcError, Transport, TransportError } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { it, noting, over, poll, until } from "./unit.ts";

type Page = Ev.Page<typeof Transfer>;

/** A page as a test compares it: its range, and its events. */
const shown = (page: Page) =>
  `${page.replaces ? "again " : ""}${page.fromBlock}..${page.toBlock} ${page.events.map(told).join(" ")}`.trim();

/** The blocks of a request for logs: its range, or the block of its hash. */
const blocksOf = ([filter]: ReadonlyArray<unknown>) => {
  const { fromBlock, toBlock, blockHash } = filter as Record<string, string>;
  return blockHash ?? `${Number(fromBlock)}..${Number(toBlock)}`;
};

const pages = (options: Parameters<typeof Ev.pages<typeof Transfer>>[1] = {}) =>
  Ev.pages(Transfer, { address: MockNode.token, fromBlock: 0n, ...options });

describe("Ev.pages", () => {
  it.effect("gives the past as one page, then a page for each new block", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit(2);
      node.emit();
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages());
        yield* has(1);
        assert.deepStrictEqual(seen.map(shown), ["0..4 +1@3 +2@3 +3@4"]);
        assert.strictEqual(seen[0]!.hash, node.chain.at(4).hash);

        node.emit();
        yield* poll;
        // a block with no event is a page all the same: the cursor moves
        node.chain.mine();
        yield* poll;
        yield* has(3);
        assert.deepStrictEqual(seen.slice(1).map(shown), ["5..5 +4@5", "6..6"]);
        assert.deepStrictEqual(
          seen.map((page) => page.hash),
          [4, 5, 6].map((number) => node.chain.at(number).hash),
        );
        // the blocks next to the head are read by their hash, whatever the page
        assert.deepStrictEqual(
          node.called("eth_getLogs").map(blocksOf),
          [0, 1, 2, 3, 4, 5, 6].map((number) => node.chain.at(number).hash),
        );
      }).pipe(over(node));
    }),
  );

  it.effect("starts with the next block when no block is given", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(Ev.pages(Transfer, { address: MockNode.token }));
        yield* poll;
        assert.deepStrictEqual(seen, []);
        node.emit();
        yield* poll;
        yield* has(1);
        assert.deepStrictEqual(seen.map(shown), ["4..4 +2@4"]);
      }).pipe(over(node));
    }),
  );

  it.effect("gives a block once it is as deep as the confirmations", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({ confirmations: 3 }));
        yield* has(1);
        // the head is block 3: block 0 is three deep, and the event of block 3 is not
        assert.deepStrictEqual(seen.map(shown), ["0..0"]);
        node.chain.mine(2);
        yield* poll;
        yield* has(2);
        assert.deepStrictEqual(seen.slice(1).map(shown), ["1..2"]);
        node.chain.mine();
        yield* poll;
        yield* has(3);
        assert.deepStrictEqual(shown(seen[2]!), "3..3 +1@3");
        assert.strictEqual(seen[2]!.hash, node.chain.at(3).hash);
      }).pipe(over(node));
    }),
  );

  it.effect(
    "takes a number of confirmations that is no whole number as the whole number below it",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 6 });
        const depths = yield* Effect.forEach([1.9, -3, Number.NaN], (confirmations) =>
          Stream.runHead(pages({ confirmations })).pipe(over(node)),
        );
        // the head is block 5
        assert.deepStrictEqual(
          depths.map((page) => Option.getOrThrow(page).toBlock),
          [4n, 5n, 5n],
        );
        // no block is ever that deep: it waits
        yield* Effect.gen(function* () {
          const { seen } = yield* noting(pages({ confirmations: Number.POSITIVE_INFINITY }));
          for (let second = 0; second < 5; second++) yield* poll;
          assert.deepStrictEqual(seen, []);
        }).pipe(over(node));
      }),
  );

  it.effect("reads the past in pieces a node accepts: the pages follow each other", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 1 });
      for (let block = 1; block < 28; block++) node.emit(block % 4 === 0 ? 2 : 0);
      node.limits.maxRange = 5;
      node.limits.refusal = "query exceeds max block range 5";
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages());
        yield* has(4);
        assert.deepStrictEqual(seen.map(shown), [
          "0..4 +1@4 +2@4",
          "5..9 +3@8 +4@8",
          "10..11",
          "12..27 +5@12 +6@12 +7@16 +8@16 +9@20 +10@20 +11@24 +12@24",
        ]);
        // each page ends on the block whose hash it holds
        for (const page of seen) {
          assert.strictEqual(page.hash, node.chain.at(Number(page.toBlock)).hash);
        }
        // One refusal told the limit: every range after it is one the node reads. The last
        // sixteen blocks are read by their hash.
        assert.deepStrictEqual(node.called("eth_getLogs").map(blocksOf), [
          "0..11",
          "0..4",
          "5..9",
          "10..11",
          ...Array.from({ length: 16 }, (_, index) => node.chain.at(12 + index).hash),
        ]);
      }).pipe(over(node));
    }),
  );

  it.effect("ends with the page of the last block asked for", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      yield* Effect.gen(function* () {
        // the chain is at block 3: the stream waits for block 5
        const { seen, has, fiber } = yield* noting(pages({ toBlock: 5n }));
        yield* has(1);
        node.emit();
        yield* poll;
        node.emit();
        node.emit();
        yield* poll;
        yield* Fiber.join(fiber);
        assert.deepStrictEqual(seen.map(shown), ["0..3 +1@3", "4..4 +2@4", "5..5 +3@5"]);
      }).pipe(over(node));
    }),
  );

  it.effect("is empty when the last block asked for is before the first", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 10 });
      const none = yield* Stream.runCollect(pages({ fromBlock: 8n, toBlock: 5n })).pipe(over(node));
      assert.deepStrictEqual(none, []);
      assert.deepStrictEqual(node.called("eth_getLogs"), []);
    }),
  );

  it.effect("after a reorg, gives a page that starts at the first block that changed", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages());
        yield* has(1);
        node.emit();
        yield* poll;
        node.emit();
        yield* poll;
        node.emit();
        yield* poll;
        yield* has(4);
        assert.deepStrictEqual(seen.map(shown), ["0..2", "3..3 +1@3", "4..4 +2@4", "5..5 +3@5"]);

        // blocks 4 and 5 are replaced by three blocks: the last one holds an event
        node.reorg(2, 2);
        node.emit();
        yield* poll;
        yield* has(5);
        // the page after it does not follow the page before: it replaces from block 4 on
        assert.deepStrictEqual(seen.slice(4).map(shown), ["again 4..6 +4@6"]);
        assert.strictEqual(seen[4]!.hash, node.chain.at(6).hash);
      }).pipe(over(node));
    }),
  );

  it.effect("does not read the first block of all again when it still stands after a reorg", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({ fromBlock: 3n }));
        for (const count of [1, 2, 3]) {
          node.emit();
          yield* poll;
          yield* has(count);
        }
        assert.deepStrictEqual(seen.map(shown), ["3..3 +1@3", "4..4 +2@4", "5..5 +3@5"]);

        node.reorg(2, 2);
        node.emit();
        yield* poll;
        yield* has(4);
        assert.deepStrictEqual(seen.slice(3).map(shown), ["again 4..6 +4@6"]);
      }).pipe(over(node));
    }),
  );

  it.effect(
    "after a reorg that follows the past at once, gives a page that goes back far enough",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 3 });
        node.emit();
        node.emit();
        yield* Effect.gen(function* () {
          const { seen, has } = yield* noting(pages());
          yield* has(1);
          assert.deepStrictEqual(seen.map(shown), ["0..4 +1@3 +2@4"]);
          // The past was one range: only its ends are remembered. Blocks 3 and 4 are replaced, and
          // nothing says that block 3 was.
          node.reorg(2);
          node.emit();
          yield* poll;
          yield* has(2);
          // block 0 still stands: all after it is read again
          assert.deepStrictEqual(shown(seen[1]!), "again 1..5 +3@5");
        }).pipe(over(node));
      }),
  );

  it.effect("gives no page for a head the chain replaced before its block was read", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      // a node that forgets the blocks a reorg left behind
      node.limits.orphans = false;
      let race = false;
      const racing = Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => {
            const [filter] = params as ReadonlyArray<object>;
            if (race && method === "eth_getLogs" && "blockHash" in filter!) {
              race = false;
              node.reorg(1, 0);
              node.emit();
            }
            return node.transport.request(method, params);
          }),
      });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages());
        yield* has(1);
        // the block is replaced between its head and the request for its logs
        race = true;
        const past = [0, 1, 2].map((number) => node.chain.at(number).hash);
        node.emit();
        const gone = node.chain.at(3).hash;
        yield* poll;
        assert.strictEqual(seen.length, 1);
        yield* poll;
        yield* has(2);
        // the page of the block that took its place follows the page before: none was given
        // for the block that is gone
        assert.deepStrictEqual(seen.map(shown), ["0..2", "3..3 +2@3"]);
        assert.strictEqual(seen[1]!.hash, node.chain.at(3).hash);
        // the block that is gone was asked for once: what follows waits for a head
        assert.deepStrictEqual(node.called("eth_getLogs").map(blocksOf), [
          ...past,
          gone,
          node.chain.at(3).hash,
        ]);
      }).pipe(
        Effect.provideService(Transport.Transport, racing),
        Effect.provideService(Block.Interval, "1 second"),
      );
    }),
  );

  it.effect("waits for a node that does not have yet the block another one showed", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const refusal = RpcError.fromWire({ code: -32000, message: "header not found" });
      let behind = 0;
      // one URL, several nodes: the one asked for the logs is behind the one that gave the head
      const balanced = Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() =>
            method === "eth_getLogs" &&
            "blockHash" in (params as ReadonlyArray<object>)[0]! &&
            behind-- > 0
              ? Effect.fail(refusal)
              : node.transport.request(method, params),
          ),
      });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages());
        yield* has(1);
        behind = 2;
        node.emit();
        yield* poll;
        yield* poll;
        yield* has(2);
        assert.deepStrictEqual(seen.map(shown), ["0..2", "3..3 +1@3"]);
      }).pipe(
        Effect.provideService(Transport.Transport, balanced),
        Effect.provideService(Block.Interval, "1 second"),
      );
    }),
  );

  it.effect("fails when a node refuses a block that is on the chain", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const refusal = RpcError.fromWire({ code: -32005, message: "limit exceeded" });
      const refusing = Transport.Transport.of({
        request: (method, params) =>
          method === "eth_getLogs" && "blockHash" in (params as ReadonlyArray<object>)[0]!
            ? Effect.fail(refusal)
            : node.transport.request(method, params),
      });
      const error = yield* Stream.runCollect(pages({ fromBlock: 2n })).pipe(
        Effect.flip,
        Effect.provideService(Transport.Transport, refusing),
      );
      assert.strictEqual(error, refusal);
    }),
  );

  it.effect("leaves the pages alone when a reorg is of blocks that are not deep enough", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 18 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({ confirmations: 3 }));
        yield* has(2);
        assert.deepStrictEqual(seen.map(shown), ["0..1", "2..14"]);
        node.reorg(2);
        node.emit();
        yield* poll;
        yield* has(3);
        // block 15 was never replaced: the next page follows the one before
        assert.deepStrictEqual(seen.map(shown), ["0..1", "2..14", "15..15"]);
      }).pipe(over(node));
    }),
  );

  it.effect("goes on by number when the stream of blocks starts over, in pieces of the past", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages());
        yield* has(1);
        // as a process that slept: more blocks than the stream of blocks walks
        node.emit();
        node.chain.mine(300);
        node.emit();
        yield* poll;
        yield* has(3);
        assert.deepStrictEqual(seen.map(shown), ["0..2", "3..288 +1@3", "289..304 +2@304"]);
        // the end of the last page was asked for first, and it had not changed
        const asked = node.chain.calls.filter(
          ([method, block]) => method === "eth_getBlockByNumber" && block !== "latest",
        );
        assert.deepStrictEqual(asked.map(([, block]) => Number(block)).slice(2, 4), [2, 288]);
      }).pipe(over(node));
    }),
  );

  it.effect(
    "when the stream of blocks starts over on another chain, gives again from the first block that changed",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 3 });
        yield* Effect.gen(function* () {
          const { seen, has } = yield* noting(pages());
          yield* has(1);
          for (const _ of [3, 4, 5]) {
            node.emit();
            yield* poll;
          }
          yield* has(4);
          // blocks 4 and 5 are replaced while the process sleeps through 300 blocks
          node.reorg(2);
          node.chain.mine(300);
          yield* poll;
          yield* has(9);
          // after a reorg, the last 64 blocks are read by their hash, sixteen at a time
          assert.deepStrictEqual(seen.slice(4, 7).map(shown), [
            "again 4..241",
            "242..257",
            "258..273",
          ]);
          assert.strictEqual(seen.at(-1)!.hash, node.chain.at(305).hash);
        }).pipe(over(node));
      }),
  );

  it.effect("gives pages of no event, and asks for no log, when a list of values is empty", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({ args: { to: [] } }));
        yield* has(1);
        node.emit();
        yield* poll;
        yield* has(2);
        assert.deepStrictEqual(seen.map(shown), ["0..3", "4..4"]);
        assert.deepStrictEqual(node.called("eth_getLogs"), []);
      }).pipe(over(node));
    }),
  );

  it.effect("fails with an AbiError for a value its field does not take, and asks nothing", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const error = yield* Stream.runCollect(pages({ args: { to: "0x1234" as never } })).pipe(
        Effect.flip,
        over(node),
      );
      assert.strictEqual(error._tag, "AbiError");
      assert.deepStrictEqual(node.calls, []);
    }),
  );

  it.effect("asks for the blocks as often as `interval` says", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({ interval: "10 seconds" }));
        yield* has(1);
        node.emit();
        yield* TestClock.adjust("9 seconds");
        assert.strictEqual(seen.length, 1);
        yield* TestClock.adjust("1 second");
        yield* has(2);
      }).pipe(over(node));
    }),
  );

  it.effect("fails with the failure of the node", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node is down",
      });
      const failing = Transport.Transport.of({
        request: (method, params) =>
          method === "eth_getLogs" ? Effect.fail(down) : node.transport.request(method, params),
      });
      const error = yield* Stream.runCollect(pages()).pipe(
        Effect.flip,
        Effect.provideService(Transport.Transport, failing),
      );
      assert.strictEqual(error, down);
    }),
  );

  it.effect("reads one block by its hash, also when the node refuses every range", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      node.chain.mine(16);
      node.limits.maxRange = 0;
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({ fromBlock: 2n, confirmations: 16 }));
        yield* has(2);
        assert.deepStrictEqual(seen.map(shown), ["2..2", "3..3 +1@3"]);
      }).pipe(over(node));
    }),
  );

  it.effect("says the latest block with each page, also of a past read in pieces", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 10 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({ maxRange: 4 }));
        yield* has(3);
        node.emit();
        yield* poll;
        yield* has(4);
        assert.deepStrictEqual(
          seen.map((page) => [page.toBlock, page.head]),
          [
            [3n, 9n],
            [7n, 9n],
            [9n, 9n],
            [10n, 10n],
          ],
        );
      }).pipe(over(node));
    }),
  );

  it.effect(
    "gives the blocks that came while a page was saved as one range, and the last ones by hash",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 3 });
        yield* Effect.gen(function* () {
          const seen: Array<string> = [];
          const heads: Array<bigint> = [];
          yield* pages().pipe(
            Stream.runForEach((page) => {
              seen.push(shown(page));
              heads.push(page.head);
              // the first page takes a minute to save
              return seen.length === 1 ? Effect.sleep("1 minute") : Effect.void;
            }),
            Effect.forkChild,
          );
          yield* until(() => seen.length === 1);
          for (let block = 3; block < 53; block++) {
            node.emit(block % 20 === 0 ? 1 : 0);
            yield* poll;
          }
          assert.strictEqual(seen.length, 1);
          for (let second = 0; second < 15; second++) yield* poll;
          assert.deepStrictEqual(seen, ["0..2", "3..36 +1@20", "37..52 +2@40"]);
          assert.deepStrictEqual(heads, [2n, 52n, 52n]);
          // seventeen requests for fifty blocks, and then one for each block
          const last = Array.from({ length: 16 }, (_, index) => node.chain.at(37 + index).hash);
          assert.deepStrictEqual(node.called("eth_getLogs").map(blocksOf).slice(3), [
            "3..36",
            ...last,
          ]);
          node.emit();
          yield* poll;
          yield* until(() => seen.length === 4);
          assert.strictEqual(seen[3], "53..53 +3@53");
          assert.strictEqual(
            node.called("eth_getLogs").map(blocksOf).at(-1),
            node.chain.at(53).hash,
          );
        }).pipe(over(node));
      }),
  );

  it.effect(
    "goes on to the head there is, and not to the one there was, while it reads the past",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 18 });
        yield* Effect.gen(function* () {
          const seen: Array<Page> = [];
          yield* pages({ maxRange: 5 }).pipe(
            Stream.runForEach((page) =>
              Effect.andThen(
                Effect.sync(() => seen.push(page)),
                Effect.sleep("1 second"),
              ),
            ),
            Effect.forkChild,
          );
          yield* until(() => seen.length === 1);
          node.chain.mine(5);
          for (let second = 0; second < 4; second++) yield* poll;
          yield* until(() => seen.length === 5);
          assert.deepStrictEqual(
            seen.map((page) => [shown(page), page.head]),
            [
              ["0..1", 17n],
              // the head moved while the first page was saved
              ["2..6", 22n],
              ["7..11", 22n],
              ["12..16", 22n],
              ["17..21", 22n],
            ],
          );
        }).pipe(over(node));
      }),
  );

  it.effect(
    "goes on after a page that took more blocks to save than are remembered, and one was replaced",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 3 });
        node.emit();
        yield* Effect.gen(function* () {
          const seen: Array<string> = [];
          yield* pages().pipe(
            Stream.runForEach((page) => {
              seen.push(shown(page));
              return seen.length === 1 ? Effect.sleep("5 minutes") : Effect.void;
            }),
            Effect.forkChild,
          );
          yield* until(() => seen.length === 1);
          // the last block of the page is replaced, and 280 follow
          node.reorg(1, 0);
          for (let block = 3; block < 283; block++) {
            node.emit(block === 3 ? 1 : 0);
            yield* poll;
          }
          const ends = () =>
            node.called("eth_getBlockByNumber").filter(([number]) => number === "0x3").length;
          const before = ends();
          for (let second = 0; second < 25; second++) yield* poll;
          assert.deepStrictEqual(seen, ["0..3 +1@3", "again 1..266 +2@3", "267..282"]);
          assert.strictEqual(ends() - before, 1);
        }).pipe(over(node));
      }),
  );

  it.effect("starts a page again at the block that changed while the program saved one", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const seen: Array<string> = [];
        yield* pages().pipe(
          Stream.runForEach((page) =>
            Effect.andThen(
              Effect.sync(() => seen.push(shown(page))),
              // the page of block 4 takes ten seconds to save
              page.toBlock === 4n ? Effect.sleep("10 seconds") : Effect.void,
            ),
          ),
          Effect.forkChild,
        );
        yield* until(() => seen.length === 1);
        node.emit();
        yield* poll;
        node.emit();
        yield* poll;
        yield* until(() => seen.length === 3);
        node.emit();
        yield* poll;
        node.reorg(2);
        node.emit();
        for (let second = 0; second < 10; second++) yield* poll;
        yield* until(() => seen.length === 4);
        // block 4 was given and replaced: the page that follows it starts there
        assert.deepStrictEqual(seen, ["0..2", "3..3 +1@3", "4..4 +2@4", "again 4..6 +4@6"]);
      }).pipe(over(node));
    }),
  );

  it.effect("gives two blocks that come together as one page", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages());
        yield* has(1);
        node.emit();
        node.emit();
        yield* poll;
        yield* has(2);
        assert.deepStrictEqual(
          seen.map((page) => [shown(page), page.head]),
          [
            ["0..2", 2n],
            ["3..4 +1@3 +2@4", 4n],
          ],
        );
      }).pipe(over(node));
    }),
  );
});
