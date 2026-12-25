import { assert, describe } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { Ev, type Hash, type Transport } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { it, noting, over, poll } from "./unit.ts";

const shown = (page: Ev.Page<typeof Transfer>) =>
  `${page.replaces ? "again " : ""}${page.fromBlock}..${page.toBlock} ${page.events.map(told).join(" ")}`.trim();

const pages = (options: Ev.PagesOptions<typeof Transfer>) =>
  Ev.pages(Transfer, { address: MockNode.token, ...options });

/** A block as the page that ended with it was saved. */
const savedAt = (node: MockNode.MockNode, ...blocks: ReadonlyArray<number>) =>
  blocks.map((block): Ev.Cursor => ({ toBlock: BigInt(block), hash: node.chain.at(block).hash }));

/** The first `count` pages after a stop. */
const first = (
  node: MockNode.MockNode,
  count: number,
  options: Ev.PagesOptions<typeof Transfer>,
): Effect.Effect<ReadonlyArray<string>, Transport.Error | object> =>
  pages(options).pipe(Stream.take(count), Stream.map(shown), Stream.runCollect, over(node));

/** The blocks that were asked for by their number. */
const checked = (node: MockNode.MockNode) =>
  node
    .called("eth_getBlockByNumber")
    .flatMap(([block]) => (block === "latest" ? [] : [Number(block)]));

describe("Ev.pages after those of an earlier run", () => {
  it.effect("goes on after the last one, whatever their order", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 20 });
      node.emit();
      const after = savedAt(node, 9, 15, 4);
      assert.deepStrictEqual(yield* first(node, 1, { fromBlock: 0n, after }), ["16..20 +1@20"]);
      // the last page is the only one that was asked about: the others are of the new page
      assert.deepStrictEqual(checked(node), [15, 16, 17, 18, 19]);
    }),
  );

  it.effect("starts at `fromBlock` when there is none", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 5 });
      assert.deepStrictEqual(yield* first(node, 1, { fromBlock: 2n, after: [] }), ["2..4"]);
    }),
  );

  it.effect("asks once about a page that the head follows", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 5 });
      node.emit();
      assert.deepStrictEqual(yield* first(node, 1, { after: savedAt(node, 4) }), ["5..5 +1@5"]);
      assert.deepStrictEqual(checked(node), [4]);
    }),
  );

  it.effect("waits for the next block when the last page is of the head", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 5 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(pages({ fromBlock: 0n, after: savedAt(node, 4) }));
        yield* poll;
        assert.deepStrictEqual(seen, []);
        node.emit();
        yield* poll;
        yield* has(1);
        assert.deepStrictEqual(seen.map(shown), ["5..5 +1@5"]);
      }).pipe(over(node));
    }),
  );

  it.effect("goes back to the last page that is still on the chain", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 20 });
      const after = savedAt(node, 10, 14, 17, 19);
      // blocks 16 to 19 are replaced while the program is stopped
      node.reorg(4);
      node.emit();
      assert.deepStrictEqual(yield* first(node, 1, { fromBlock: 0n, after }), [
        "again 15..20 +1@20",
      ]);
      // the end of each page, from the last one back to one that stands
      assert.deepStrictEqual(checked(node).slice(0, 3), [19, 17, 14]);
    }),
  );

  it.effect(
    "goes back 64 blocks when the one page it was given is gone, and not before `fromBlock`",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 200 });
        const after = savedAt(node, 199);
        node.reorg(3);
        // the last 64 blocks are read by their hash then, sixteen at a time
        assert.deepStrictEqual(yield* first(node, 1, { fromBlock: 0n, after }), ["again 135..135"]);
        assert.deepStrictEqual(yield* first(node, 1, { fromBlock: 150n, after }), [
          "again 150..165",
        ]);
        assert.deepStrictEqual(yield* first(node, 1, { after }), ["again 135..135"]);
      }),
  );

  it.effect("does not skip what a tag of `fromBlock` has moved past", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 20 });
      const after = savedAt(node, 9);
      const options = { fromBlock: "latest", after } as const;
      assert.deepStrictEqual(yield* first(node, 1, options), ["10..19"]);
      node.reorg(12);
      // and block 9 is read again once it was replaced
      assert.deepStrictEqual(yield* first(node, 1, options), ["again 0..15"]);
    }),
  );

  it.effect("takes the page that is on the chain of two that end at one height", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 10 });
      const stale: Ev.Cursor = { toBlock: 9n, hash: `0x${"ab".repeat(32)}` as Hash.Hash };
      const [saved] = savedAt(node, 9);
      node.emit();
      node.emit();
      for (const after of [
        [saved!, stale],
        [stale, saved!],
      ]) {
        assert.deepStrictEqual(yield* first(node, 1, { fromBlock: 0n, after }), [
          "10..11 +1@10 +2@11",
        ]);
      }
    }),
  );

  it.effect("follows a reorg of the pages it was given once it runs", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 10 });
      yield* Effect.gen(function* () {
        const after = savedAt(node, 5, 7, 8);
        const { seen, has } = yield* noting(pages({ fromBlock: 0n, after }));
        yield* has(1);
        node.reorg(3);
        node.emit();
        yield* poll;
        yield* has(2);
        // blocks 7 to 9 are replaced: 5 is the last page that stands
        assert.deepStrictEqual(seen.map(shown), ["9..9", "again 6..10 +1@10"]);
      }).pipe(over(node));
    }),
  );

  it.effect("ends at once when the last block asked for was read", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 10 });
      const after = savedAt(node, 5);
      const none = yield* Stream.runCollect(pages({ after, toBlock: 5n })).pipe(over(node));
      assert.deepStrictEqual(none, []);
      assert.deepStrictEqual(node.called("eth_getLogs"), []);
    }),
  );

  it.effect("counts the confirmations from the head", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 10 });
      const options = { after: savedAt(node, 4), confirmations: 3 };
      assert.deepStrictEqual(yield* first(node, 1, options), ["5..6"]);
    }),
  );
});
