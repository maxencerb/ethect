import { assert, describe, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Ev } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { noting, over, poll, until } from "./unit.ts";

const methods = (node: MockNode.MockNode) => node.calls.map(([method]) => method);

describe("Ev.watch", () => {
  it.effect("without a block to start from, starts with the block after the latest", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(Ev.watch(Transfer, { address: MockNode.token }));
        yield* until(() => node.called("eth_getFilterChanges").length === 1);
        // the latest block is read for its number, and its event is not given
        assert.deepStrictEqual(methods(node).slice(0, 2), [
          "eth_getBlockByNumber",
          "eth_newFilter",
        ]);
        assert.deepStrictEqual(seen, []);
        node.emit();
        yield* poll;
        yield* has(1);
        assert.deepStrictEqual(seen.map(told), ["+2@4"]);
      }).pipe(over(node));
    }),
  );

  it.effect("starts from a block named by a tag or by its hash", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      node.emit();
      const { hash } = node.chain.at(4);
      yield* Effect.gen(function* () {
        const byHash = yield* noting(
          Ev.watch(Transfer, { address: MockNode.token, fromBlock: { blockHash: hash } }),
        );
        const byTag = yield* noting(
          Ev.watch(Transfer, { address: MockNode.token, fromBlock: "latest" }),
        );
        yield* byHash.has(1);
        yield* byTag.has(1);
        assert.deepStrictEqual(byHash.seen.map(told), ["+2@4"]);
        // the latest block is one that happened: its event is given
        assert.deepStrictEqual(byTag.seen.map(told), ["+2@4"]);
      }).pipe(over(node));
    }),
  );

  it.effect("with confirmations, is the pages of Ev.pages, one event after the other", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit(2);
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(
          Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n, confirmations: 2 }),
        );
        yield* poll;
        // the head is block 3: its events are not two deep
        assert.deepStrictEqual(seen, []);
        node.emit();
        node.chain.mine();
        yield* poll;
        yield* has(2);
        assert.deepStrictEqual(seen.map(told), ["+1@3", "+2@3"]);
        node.chain.mine();
        yield* poll;
        yield* has(3);
        assert.deepStrictEqual(seen.map(told), ["+1@3", "+2@3", "+3@4"]);
        // no source is asked: neither a filter nor a subscription
        assert.deepStrictEqual(node.called("eth_newFilter"), []);
      }).pipe(over(node));
    }),
  );

  it.effect("asks a node that does not push as often as `interval` says", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(
          Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n, interval: "10 seconds" }),
        );
        yield* until(() => node.called("eth_getFilterChanges").length === 1);
        node.emit();
        yield* TestClock.adjust("9 seconds");
        assert.deepStrictEqual(seen, []);
        yield* TestClock.adjust("1 second");
        yield* has(1);
        assert.strictEqual(node.called("eth_getFilterChanges").length, 2);
      }).pipe(over(node));
    }),
  );

  it.effect("gives no event, and asks nothing, when no log can match", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      yield* Effect.gen(function* () {
        const watchers = yield* Effect.all([
          noting(Ev.watch(Transfer, { address: MockNode.token, args: { to: [] }, fromBlock: 0n })),
          noting(Ev.watch(Transfer, { address: [], fromBlock: 0n })),
          noting(Ev.watch([], { fromBlock: 0n })),
        ]);
        yield* poll;
        node.emit();
        yield* poll;
        assert.deepStrictEqual(
          watchers.map((watcher) => watcher.seen),
          [[], [], []],
        );
        assert.deepStrictEqual(node.calls, []);
      }).pipe(over(node));
    }),
  );

  it.effect("fails with an AbiError for a value its field does not take, and asks nothing", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const errors = yield* Effect.all([
        Effect.flip(Stream.runDrain(Ev.watch(Transfer, { args: { to: 12 as never } }))),
        Effect.flip(
          Stream.runDrain(Ev.watch(Transfer, { args: { to: 12 as never }, confirmations: 2 })),
        ),
      ]).pipe(over(node));
      assert.deepStrictEqual(
        errors.map((error) => error._tag),
        ["AbiError", "AbiError"],
      );
      assert.deepStrictEqual(node.calls, []);
    }),
  );

  it.effect("gives what a source of your own gives, from the block it is asked", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      const asked: Array<unknown> = [];
      const source: Ev.Source = {
        logs: (filter) => {
          asked.push(filter);
          return Stream.empty;
        },
      };
      const none = yield* Stream.runCollect(
        Ev.watch(Transfer, { address: MockNode.token, fromBlock: 2n }).pipe(
          Stream.provideService(Ev.Source, source),
        ),
      ).pipe(over(node));
      assert.deepStrictEqual(none, []);
      assert.deepStrictEqual(asked, [
        { address: MockNode.token, topics: [MockNode.transfer], fromBlock: 2n },
      ]);
    }),
  );
});
