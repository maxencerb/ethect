import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Block, Ev, RpcError, Transport } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import * as MockSocket from "../harness/mockSocket.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { noting, over, poll, until } from "./unit.ts";

/** The transfers of the mock token since the first block, as they come from a source. */
const watching = (source: Ev.Source) =>
  noting(
    Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(
      Stream.map(told),
      Stream.provideService(Ev.Source, source),
    ),
  );

const methods = (node: MockNode.MockNode) => node.calls.map(([method]) => method);

/** The blocks of a request for logs: its range, or the block of its hash. */
const blocksOf = ([filter]: ReadonlyArray<unknown>) => {
  const { fromBlock, toBlock, blockHash } = filter as Record<string, string>;
  return blockHash ?? `${Number(fromBlock)}..${toBlock === "latest" ? toBlock : Number(toBlock)}`;
};

describe("Ev.filter", () => {
  it.effect("installs a filter, reads what it did not see, then asks for its changes", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit(2);
      yield* Effect.gen(function* () {
        const { seen, has, stop } = yield* watching(Ev.filter);
        yield* has(2);
        assert.deepStrictEqual(seen, ["+1@3", "+2@3"]);
        // the filter is there before the past is read: nothing mined in between is missed
        assert.deepStrictEqual(methods(node).slice(0, 4), [
          "eth_newFilter",
          "eth_getBlockByNumber",
          "eth_getLogs",
          "eth_getFilterChanges",
        ]);
        assert.deepStrictEqual(node.calls[0], [
          "eth_newFilter",
          { address: MockNode.token, topics: [MockNode.transfer] },
        ]);
        assert.deepStrictEqual(node.called("eth_getLogs").map(blocksOf), ["0..latest"]);

        node.emit();
        yield* poll;
        node.chain.mine();
        yield* poll;
        node.emit(2);
        yield* poll;
        yield* has(5);
        assert.deepStrictEqual(seen.slice(2), ["+3@4", "+4@6", "+5@6"]);
        // once for the past: from then on the filter is all that is asked
        assert.strictEqual(node.called("eth_getLogs").length, 1);
        assert.strictEqual(node.called("eth_getFilterChanges").length, 4);

        // the filter goes with the stream
        assert.strictEqual(node.filters(), 1);
        yield* stop;
        yield* until(() => node.filters() === 0);
        assert.deepStrictEqual(node.calls.at(-1), ["eth_uninstallFilter", "0x1"]);
      }).pipe(over(node));
    }),
  );

  it.effect("goes on with a new filter when the node forgets its filter", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.filter);
        yield* has(1);
        node.emit();
        yield* poll;
        yield* has(2);

        // the node restarts: the filter is gone, and what is mined before the next one is not in it
        node.forget();
        node.emit();
        node.emit();
        yield* poll;
        yield* has(4);
        node.emit();
        yield* poll;
        yield* has(5);
        // every event, once
        assert.deepStrictEqual(seen, ["+1@3", "+2@4", "+3@5", "+4@6", "+5@7"]);
        assert.strictEqual(node.called("eth_newFilter").length, 2);
        // what the new filter did not see is read from the last block that gave a log
        assert.deepStrictEqual(node.called("eth_getLogs").map(blocksOf), [
          "0..latest",
          "4..latest",
        ]);
      }).pipe(over(node));
    }),
  );

  it.effect("gives a log the chain took back again, as removed, then the new ones", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.filter);
        yield* poll;
        node.emit();
        node.emit(2);
        yield* poll;
        yield* has(3);
        node.reorg(2);
        node.emit();
        yield* poll;
        yield* has(7);
        assert.deepStrictEqual(seen, ["+1@3", "+2@4", "+3@4", "-1@3", "-2@4", "-3@4", "+4@5"]);
      }).pipe(over(node));
    }),
  );

  it.effect("asks for the changes with each new block when no interval is set", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.filter);
        yield* until(() => node.called("eth_getFilterChanges").length === 1);
        // blocks 12 seconds apart are asked for every 4 seconds: no block, no question
        yield* TestClock.adjust("8 seconds");
        assert.strictEqual(node.called("eth_getFilterChanges").length, 1);
        node.emit();
        yield* TestClock.adjust("4 seconds");
        yield* has(1);
        assert.deepStrictEqual(seen, ["+1@3"]);
        assert.strictEqual(node.called("eth_getFilterChanges").length, 2);
      }).pipe(
        Effect.provide(
          Layer.merge(
            Layer.succeed(Transport.Transport)(node.transport),
            Layer.succeed(Block.Interval)("auto"),
          ),
        ),
      );
    }),
  );

  it.effect.each([
    { filters: "none", why: "a node that has no filters" },
    { filters: "lost", why: "a node that takes a filter and does not answer for it" },
  ] as const)("is Ev.polling for good on $why", ({ filters }) =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.limits.filters = filters;
      node.emit();
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.filter);
        yield* has(1);
        node.emit();
        yield* poll;
        node.emit();
        yield* poll;
        yield* has(3);
        assert.deepStrictEqual(seen, ["+1@3", "+2@4", "+3@5"]);
        // one filter was tried, and no other
        assert.strictEqual(node.called("eth_newFilter").length, 1);
        // each new block is read by its hash
        assert.deepStrictEqual(node.called("eth_getLogs").map(blocksOf).slice(-2), [
          node.chain.at(4).hash,
          node.chain.at(5).hash,
        ]);
      }).pipe(over(node));
    }),
  );
});

describe("Ev.polling", () => {
  it.effect("reads the past as a range, then each new block by its hash", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit(2);
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.polling);
        yield* has(2);
        node.emit();
        yield* poll;
        node.chain.mine();
        node.emit();
        yield* poll;
        yield* has(4);
        assert.deepStrictEqual(seen, ["+1@3", "+2@3", "+3@4", "+4@6"]);
        assert.deepStrictEqual(node.called("eth_getLogs").map(blocksOf), [
          "0..2",
          ...[3, 4, 5, 6].map((number) => node.chain.at(number).hash),
        ]);
        assert.deepStrictEqual(node.called("eth_newFilter"), []);
      }).pipe(over(node));
    }),
  );

  it.effect(
    "gives the logs of the blocks a reorg replaced again, as removed, then the new ones",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 3 });
        yield* Effect.gen(function* () {
          const { seen, has } = yield* watching(Ev.polling);
          yield* poll;
          node.emit();
          yield* poll;
          node.emit(2);
          yield* poll;
          node.emit();
          yield* poll;
          yield* has(4);
          // blocks 4 and 5 are replaced: block 3 stands
          node.reorg(2);
          node.emit();
          yield* poll;
          yield* has(8);
          assert.deepStrictEqual(seen, [
            "+1@3",
            "+2@4",
            "+3@4",
            "+4@5",
            "-2@4",
            "-3@4",
            "-4@5",
            "+5@6",
          ]);
        }).pipe(over(node));
      }),
  );

  it.effect(
    "reads the blocks it was not given as a range when the stream of blocks starts over",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 3 });
        yield* Effect.gen(function* () {
          const { seen, has } = yield* watching(Ev.polling);
          yield* poll;
          node.emit();
          yield* poll;
          yield* has(1);
          // more blocks than the stream of blocks walks: it gives the last one alone
          node.emit();
          node.chain.mine(300);
          node.emit();
          yield* poll;
          yield* has(3);
          assert.deepStrictEqual(seen, ["+1@3", "+2@4", "+3@305"]);
          assert.deepStrictEqual(node.called("eth_getLogs").map(blocksOf).slice(-2), [
            "4..304",
            node.chain.at(305).hash,
          ]);
        }).pipe(over(node));
      }),
  );

  it.effect("takes back what it gave when the stream of blocks starts over on another chain", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.polling);
        yield* poll;
        node.emit();
        yield* poll;
        node.emit();
        yield* poll;
        yield* has(2);
        // block 4 is replaced while the process sleeps through 300 blocks
        node.reorg(1);
        node.chain.mine(300);
        node.emit();
        yield* poll;
        yield* has(4);
        assert.deepStrictEqual(seen, ["+1@3", "+2@4", "-2@4", "+3@305"]);
      }).pipe(over(node));
    }),
  );
});

/** The mock node behind a socket: it answers over it, and pushes its logs when a test says so. */
const pushing = (node: MockNode.MockNode, options: { readonly refuses?: boolean } = {}) => {
  let subscriptions = 0;
  const socket = MockSocket.make((message) => {
    const answer = (result: unknown) => ({ jsonrpc: "2.0", id: message.id, result });
    const refuse = (error: { readonly code: number; readonly message: string }) => ({
      jsonrpc: "2.0",
      id: message.id,
      error: { code: error.code, message: error.message },
    });
    if (message.method === "eth_unsubscribe") return answer(true);
    if (message.method === "eth_subscribe") {
      return options.refuses === true
        ? refuse({ code: -32601, message: "Method not found" })
        : answer(`0xsub${++subscriptions}`);
    }
    try {
      return answer(node.answer(message.method, message.params));
    } catch (error) {
      return refuse(error as RpcError.RpcError);
    }
  });
  return {
    socket,
    /** Pushes what the node mined, and took back, since the last push: to the subscription of the moment. */
    push: () => {
      for (const result of node.news()) {
        socket.push({
          jsonrpc: "2.0",
          method: "eth_subscription",
          params: { subscription: `0xsub${subscriptions}`, result },
        });
      }
    },
    sent: (method: string) => socket.sent.filter((message) => message.method === method),
    run: Effect.provide(Transport.ipc().pipe(Layer.provide(socket.layer))),
  };
};

describe("Ev.subscription", () => {
  it.effect("reads what the subscription did not see, then gives what the node pushes", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      const { push, sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.subscription);
        yield* has(1);
        yield* until(() => sent("eth_subscribe").length === 1);
        assert.deepStrictEqual(sent("eth_subscribe")[0].params, [
          "logs",
          { address: MockNode.token, topics: [MockNode.transfer] },
        ]);
        assert.deepStrictEqual(node.called("eth_getLogs").map(blocksOf), ["0..latest"]);
        node.news();

        node.emit(2);
        push();
        yield* has(3);
        node.reorg(1);
        node.emit();
        push();
        yield* has(6);
        assert.deepStrictEqual(seen, ["+1@3", "+2@4", "+3@4", "-2@4", "-3@4", "+4@5"]);
        // The first log the node pushed showed that it had the subscription: what was mined
        // until then was read once more, and the logs it holds were not given twice.
        assert.deepStrictEqual(node.called("eth_getLogs").map(blocksOf), [
          "0..latest",
          "4..latest",
        ]);
        // nothing is polled, and nothing else is asked
        yield* TestClock.adjust("1 minute");
        assert.strictEqual(node.called("eth_getLogs").length, 2);
        assert.deepStrictEqual(node.called("eth_newFilter"), []);
      }).pipe(run);
    }),
  );

  it.effect("after a dropped connection, reads what was mined while there was none", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const { socket, push, sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.subscription);
        yield* until(() => node.called("eth_getLogs").length === 1);
        yield* until(() => sent("eth_subscribe").length === 1);
        node.emit();
        push();
        yield* has(1);

        // a connection that lasted is replaced at once
        yield* TestClock.adjust("5 seconds");
        socket.drop();
        // mined while there was no connection: the node pushes none of it
        node.emit();
        node.emit(2);
        node.news();
        yield* has(4);
        assert.deepStrictEqual(seen, ["+1@3", "+2@4", "+3@5", "+4@5"]);
        assert.strictEqual(socket.connections(), 2);
        yield* until(() => sent("eth_subscribe").length === 2);
        // read from the block after the last one that was read
        assert.deepStrictEqual(node.called("eth_getLogs").map(blocksOf), [
          "0..latest",
          "3..latest",
          "4..latest",
        ]);

        // and the subscription of the new connection carries on
        node.emit();
        push();
        yield* has(5);
        assert.deepStrictEqual(seen.at(-1), "+5@6");
      }).pipe(run);
    }),
  );

  it.effect("is Ev.filter on a transport that cannot push", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.subscription);
        yield* has(1);
        node.emit();
        yield* poll;
        yield* has(2);
        assert.deepStrictEqual(seen, ["+1@3", "+2@4"]);
        assert.strictEqual(node.called("eth_newFilter").length, 1);
      }).pipe(over(node));
    }),
  );

  it.effect("is Ev.filter on a node that refuses the subscription", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      const { sent, run } = pushing(node, { refuses: true });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.subscription);
        yield* has(1);
        node.emit();
        yield* poll;
        yield* has(2);
        // what was read before the refusal is not given again by the filter
        assert.deepStrictEqual(seen, ["+1@3", "+2@4"]);
        assert.strictEqual(sent("eth_subscribe").length, 1);
        assert.strictEqual(sent("eth_newFilter").length, 1);
      }).pipe(run, Effect.provideService(Block.Interval, "1 second"));
    }),
  );
});

describe("Ev.Source", () => {
  it.effect("is Ev.subscription unless another is given", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Ev.Source, Ev.subscription);
    }),
  );
});
