import { assert, describe } from "@effect/vitest";
import { Effect, Fiber, Latch, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Block, Ev, RpcError, Transport } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import * as MockSocket from "../harness/mockSocket.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { it, noting, over, poll, until } from "./unit.ts";
import { alone } from "../harness/transports.ts";

/** The transfers of the mock token since the first block, as they come from a source. */
const watching = (source: Ev.Source) =>
  noting(
    Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(
      Stream.map(told),
      Stream.provideService(Ev.Source, source),
    ),
  );

const methods = (node: MockNode.MockNode) => node.calls.map(([method]) => method);

/** What was read for its logs: `0..92` is a range, and `93, 94` are blocks read by their hash. */
const reads = (node: MockNode.MockNode) =>
  node.called("eth_getLogs").reduce<ReadonlyArray<string>>((before, [filter]) => {
    const { fromBlock, toBlock, blockHash } = filter as Record<string, string>;
    if (blockHash === undefined) return [...before, `${Number(fromBlock)}..${Number(toBlock)}`];
    const block = String(Number(`0x${blockHash.slice(4)}`));
    const last = before.at(-1);
    return last === undefined || last.includes("..")
      ? [...before, block]
      : [...before.slice(0, -1), `${last}, ${block}`];
  }, []);

/** Blocks read by their hash, as {@link reads} says it. */
const blocks = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index).join(", ");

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
        assert.strictEqual(methods(node)[0], "eth_newFilter");
        assert.deepStrictEqual(node.calls[0], [
          "eth_newFilter",
          { address: MockNode.token, topics: [MockNode.transfer] },
        ]);
        assert.deepStrictEqual(reads(node), ["0, 1, 2, 3"]);

        node.emit();
        yield* poll;
        node.chain.mine();
        yield* poll;
        node.emit(2);
        yield* poll;
        yield* has(5);
        assert.deepStrictEqual(seen.slice(2), ["+3@4", "+4@6", "+5@6"]);
        // once for the past: from then on the filter is all that is asked
        assert.strictEqual(reads(node).length, 1);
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
      const node = MockNode.make({ length: 100 });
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
        assert.deepStrictEqual(seen, ["+1@100", "+2@101", "+3@102", "+4@103", "+5@104"]);
        assert.strictEqual(node.called("eth_newFilter").length, 2);
        // The second one goes on from sixteen blocks before the last one given: the first reading
        // had no 32 blocks after it, so its last blocks are read again.
        assert.deepStrictEqual(reads(node), ["0..84", blocks(85, 100), "85..87", blocks(88, 103)]);
      }).pipe(over(node));
    }),
  );

  it.effect(
    "between two filters, takes back what a reorg replaced, then gives what replaced it",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 100 });
        yield* Effect.gen(function* () {
          const { seen, has } = yield* watching(Ev.filter);
          yield* poll;
          node.emit();
          node.emit();
          yield* poll;
          yield* has(2);

          // The node restarts and forgets the filter. Meanwhile the two blocks are replaced:
          // no filter was there to be told.
          node.forget();
          node.reorg(2, 0);
          node.emit();
          yield* poll;
          yield* has(5);
          assert.deepStrictEqual(seen, ["+1@100", "+2@101", "-1@100", "-2@101", "+3@100"]);
        }).pipe(over(node));
      }),
  );

  it.effect("keeps its filter when the node is over its rate, which is the failure", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const limited = RpcError.fromWire({ code: -32005, message: "rate limit exceeded" });
      const busy = Transport.Transport.of({
        request: (method, params) =>
          method === "eth_getFilterChanges"
            ? Effect.fail(limited)
            : node.transport.request(method, params),
      });
      const { fiber } = yield* watching(Ev.filter).pipe(
        Effect.provideService(Transport.Transport, busy),
        Effect.provideService(Block.Interval, "1 second"),
      );
      yield* poll;
      assert.strictEqual(yield* Effect.flip(Fiber.join(fiber)), limited);
      assert.strictEqual(node.called("eth_newFilter").length, 1);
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
    // each way a node, or a wallet in front of one, says it has no such method
    { filters: "none", noMethod: -32601, why: "a node that has no filters" },
    { filters: "none", noMethod: -32004, why: "a node that does not support filters" },
    { filters: "none", noMethod: 4200, why: "a wallet whose node has no filters" },
    { filters: "lost", noMethod: -32601, why: "a node that takes a filter and does not answer" },
  ] as const)("is Ev.polling for good on $why", ({ filters, noMethod }) =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.limits.filters = filters;
      node.limits.noMethod = noMethod;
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
        assert.match(reads(node).at(-1)!, / 4, 5$/);
      }).pipe(over(node));
    }),
  );

  it.effect("when polling takes over, it knows what the filter gave: a reorg takes it back", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 100 });
      node.limits.filters = "lost";
      node.emit();
      node.emit();
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.filter);
        yield* has(2);
        yield* poll;
        // the block of the second event is replaced by one that holds another
        node.reorg(1, 0);
        node.emit();
        yield* poll;
        yield* has(4);
        assert.deepStrictEqual(seen, ["+1@100", "+2@101", "-2@101", "+3@101"]);
        // and what it read: the past is read once
        assert.strictEqual(reads(node).filter((blocks) => blocks.startsWith("0..")).length, 1);
      }).pipe(over(node));
    }),
  );

  it.effect.each([
    { fromBlock: 0n, again: "0..18", why: "the first block of a chain" },
    { fromBlock: 1n, again: "1..18", why: "the first block asked for" },
    { fromBlock: 25n, again: "18..18", why: "no block after the last one it reads" },
  ])("reads once more from $why", ({ fromBlock, again }) =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(
          Ev.watch(Transfer, { address: MockNode.token, fromBlock }).pipe(
            Stream.map(told),
            Stream.provideService(Ev.Source, Ev.filter),
          ),
        );
        yield* poll;
        const before = reads(node);
        for (let block = 3; block <= 36; block++) {
          node.emit(block === 26 ? 1 : 0);
          yield* poll;
        }
        yield* has(1);
        assert.deepStrictEqual(seen, ["+1@26"]);
        assert.deepStrictEqual(reads(node), [...before, again]);
      }).pipe(over(node));
    }),
  );
});

describe("Ev.polling", () => {
  it.effect("reads the past as a range, then the blocks near the head by their hash", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 20 });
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
        assert.deepStrictEqual(seen, ["+1@20", "+2@20", "+3@21", "+4@23"]);
        assert.deepStrictEqual(reads(node), ["0..4", blocks(5, 23)]);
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
          assert.deepStrictEqual(reads(node).slice(-2), ["4..289", blocks(290, 305)]);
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

  it.effect("takes back what it read as a range when a reorg follows it at once", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      node.emit();
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.polling);
        yield* has(2);
        // The past was read as a range: only its last block is remembered. Blocks 3 and 4 are
        // replaced, and nothing says that block 3 was: the blocks before are read again.
        node.reorg(2);
        node.emit();
        yield* poll;
        yield* has(5);
        assert.deepStrictEqual(seen, ["+1@3", "+2@4", "-1@3", "-2@4", "+3@5"]);
      }).pipe(over(node));
    }),
  );

  it.effect("takes back nothing that is still on the chain when it reads blocks again", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      node.emit();
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.polling);
        yield* has(2);
        // only block 4 is replaced: block 3 is read again, and its event is neither taken back
        // nor given twice
        node.reorg(1);
        node.emit();
        yield* poll;
        yield* has(4);
        assert.deepStrictEqual(seen, ["+1@3", "+2@4", "-2@4", "+3@5"]);
      }).pipe(over(node));
    }),
  );

  it.effect("goes on when the chain replaces a head before its block is read", () =>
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
        const { seen, has } = yield* watching(Ev.polling);
        yield* poll;
        // the block is replaced between its head and the request for its logs
        race = true;
        node.emit();
        yield* poll;
        assert.deepStrictEqual(seen, []);
        yield* poll;
        yield* has(1);
        // the event of the block that took its place, and no failure
        assert.deepStrictEqual(seen, ["+2@3"]);
      }).pipe(
        Effect.provideService(Transport.Transport, racing),
        Effect.provideService(Block.Interval, "1 second"),
      );
    }),
  );
});

/** Lets the other fibers run for a while: long enough for anything that is not waiting to be done. */
const settled = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, {
  discard: true,
});

/** The mock node behind a socket: it answers over it, and pushes its logs when a test says so. */
const pushing = (
  node: MockNode.MockNode,
  options: {
    readonly refuses?: boolean;
    /** The node is over its rate when it is asked for a subscription. */
    readonly limits?: boolean;
    /** The node answers `eth_subscribe` when the test says so, and not before. */
    readonly holds?: boolean;
    readonly socket?: Transport.SocketOptions;
  } = {},
) => {
  let subscriptions = 0;
  const held: Array<{ readonly id: unknown }> = [];
  const socket = MockSocket.make((message) => {
    const answer = (result: unknown) => ({ jsonrpc: "2.0", id: message.id, result });
    const refuse = (error: { readonly code: number; readonly message: string }) => ({
      jsonrpc: "2.0",
      id: message.id,
      error: { code: error.code, message: error.message },
    });
    if (message.method === "eth_unsubscribe") return answer(true);
    if (message.method === "eth_subscribe") {
      // the heads: a watcher follows them until what it read once is deep enough to be read again
      if (message.params[0] === "newHeads") return answer("0xheads");
      if (options.holds === true) return void held.push(message);
      if (options.limits === true) return refuse({ code: -32005, message: "rate limit exceeded" });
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
    /** Answers the `eth_subscribe` that waits: from then on the node has the subscription. */
    answer: () =>
      socket.push({ jsonrpc: "2.0", id: held.shift()!.id, result: `0xsub${++subscriptions}` }),
    /** Pushes what the node mined, and took back, since the last push: to the subscription of the moment. */
    push: (times = 1) => {
      for (const result of node.news()) {
        for (let said = 0; said < times; said++) {
          socket.push({
            jsonrpc: "2.0",
            method: "eth_subscription",
            params: { subscription: `0xsub${subscriptions}`, result },
          });
        }
      }
    },
    /** Pushes the block at the head. */
    pushHead: () =>
      socket.push({
        jsonrpc: "2.0",
        method: "eth_subscription",
        params: { subscription: "0xheads", result: node.chain.wireAt() },
      }),
    /** The requests of a method. For `eth_subscribe`, those for logs. */
    sent: (method: string) =>
      socket.sent.filter(
        (message) => message.method === method && message.params[0] !== "newHeads",
      ),
    run: Effect.provide(alone(Transport.ipc(options.socket)).pipe(Layer.provide(socket.layer))),
  };
};

describe("Ev.subscription", () => {
  it.effect("reads what the subscription did not see, then gives what the node pushes", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 100 });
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
        const past = ["0..84", blocks(85, 100)];
        assert.deepStrictEqual(reads(node), past);
        node.news();

        node.emit(2);
        push();
        yield* has(3);
        node.reorg(1);
        node.emit();
        push();
        yield* has(6);
        assert.deepStrictEqual(seen, ["+1@100", "+2@101", "+3@101", "-2@101", "-3@101", "+4@102"]);
        // The past was read once, when the node had the subscription: nothing is read again
        // when it pushes, nothing is polled, and nothing else is asked.
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(reads(node), past);
        assert.deepStrictEqual(node.called("eth_newFilter"), []);
      }).pipe(run);
    }),
  );

  it.effect(
    "gives a log the chain took back before the logs that replaced it, also as the first push",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 100 });
        node.emit();
        const { push, sent, run } = pushing(node);
        yield* Effect.gen(function* () {
          const { seen, has } = yield* watching(Ev.subscription);
          yield* has(1);
          yield* until(() => sent("eth_subscribe").length === 1);
          node.news();
          // the first thing the node pushes is that the event was taken back
          node.reorg(1, 0);
          node.emit();
          push();
          yield* has(3);
          assert.deepStrictEqual(seen, ["+1@100", "-1@100", "+2@100"]);
        }).pipe(run);
      }),
  );

  it.effect("after a dropped connection, reads what was mined while there was none", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 100 });
      const { socket, push, sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.subscription);
        yield* until(() => sent("eth_subscribe").length === 1);
        yield* until(() => node.called("eth_getLogs").length === 17);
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
        assert.deepStrictEqual(seen, ["+1@100", "+2@101", "+3@102", "+4@102"]);
        assert.strictEqual(socket.connections(), 2);
        yield* until(() => sent("eth_subscribe").length === 2);
        // Once per connection. The second reading goes on from sixteen blocks before the last one
        // given: the first had no 32 blocks after it.
        assert.deepStrictEqual(reads(node), ["0..83", blocks(84, 99), "84..86", blocks(87, 102)]);

        // and the subscription of the new connection carries on
        node.emit();
        push();
        yield* has(5);
        assert.deepStrictEqual(seen.at(-1), "+5@103");
      }).pipe(run);
    }),
  );

  it.effect(
    "after a dropped connection, takes back what a reorg replaced meanwhile, then gives what replaced it",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 100 });
        const { socket, push, sent, run } = pushing(node);
        yield* Effect.gen(function* () {
          const { seen, has } = yield* watching(Ev.subscription);
          yield* until(() => sent("eth_subscribe").length === 1);
          node.emit();
          node.emit();
          push();
          yield* has(2);

          yield* TestClock.adjust("5 seconds");
          socket.drop();
          // while there is no connection, the two blocks are replaced by three that hold events
          node.reorg(2, 0);
          node.emit();
          node.emit();
          node.emit();
          node.news();
          yield* has(7);
          // The node had nobody to tell of the reorg. On the new connection the last blocks are
          // read again: the events that are not there any more are taken back before the new ones
          // are given.
          assert.deepStrictEqual(seen, [
            "+1@100",
            "+2@101",
            "-1@100",
            "-2@101",
            "+3@100",
            "+4@101",
            "+5@102",
          ]);
        }).pipe(run);
      }),
  );

  it.effect(
    "a reader too slow for what the node pushes is given every event, from the blocks",
    () =>
      Effect.gen(function* () {
        const node = MockNode.make({ length: 100 });
        const { socket, push, sent, run } = pushing(node, { socket: { maxAnswerBytes: 60_000 } });
        yield* Effect.gen(function* () {
          const slow = Latch.makeUnsafe(false);
          const { seen, has } = yield* noting(
            Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(
              Stream.map(told),
              Stream.provideService(Ev.Source, Ev.subscription),
              Stream.tap(() => slow.await),
            ),
          );
          yield* until(() => sent("eth_subscribe").length === 1);
          yield* until(() => node.called("eth_getLogs").length === 17);
          // the node says each one twenty times: more than what waits for a reader
          for (let block = 0; block < 30; block++) {
            node.emit();
            push(20);
          }
          slow.openUnsafe();
          yield* has(30);
          // it is subscribed again, on the same connection, and what follows is pushed
          yield* until(() => sent("eth_subscribe").length === 2);
          node.emit();
          push();
          yield* has(31);
          const asked = socket.sent.length;
          yield* TestClock.adjust("1 minute");
          assert.strictEqual(socket.sent.length, asked);
          assert.deepStrictEqual(
            seen,
            Array.from({ length: 31 }, (_, index) => `+${index + 1}@${100 + index}`),
          );
          assert.strictEqual(socket.connections(), 1);
        }).pipe(run);
      }),
  );

  it.effect("reads what it missed once the node has the subscription, and not before", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 100 });
      node.emit();
      const { socket, push, sent, answer, run } = pushing(node, { holds: true });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.subscription);
        yield* until(() => sent("eth_subscribe").length === 1);
        // The node has the request and has not answered. What is read now could be followed
        // by an event that is neither read nor pushed: nothing is read, and nothing is given.
        yield* settled;
        assert.deepStrictEqual(methods(node), []);
        assert.deepStrictEqual(seen, []);
        // emitted before the answer: it is among what is read
        node.emit();
        answer();
        yield* has(2);
        assert.deepStrictEqual(seen, ["+1@100", "+2@101"]);
        assert.strictEqual(socket.sent[0].method, "eth_subscribe");
        node.news();
        const before = reads(node);

        // The same on the connection that replaces it.
        yield* TestClock.adjust("5 seconds");
        socket.drop();
        node.emit();
        node.news();
        yield* until(() => sent("eth_subscribe").length === 2);
        yield* settled;
        assert.deepStrictEqual(reads(node), before);
        assert.strictEqual(seen.length, 2);
        node.emit();
        node.news();
        answer();
        yield* has(4);
        assert.deepStrictEqual(seen.slice(2), ["+3@102", "+4@103"]);
        // and what the node pushes from then on follows
        node.emit();
        push();
        yield* has(5);
        assert.deepStrictEqual(seen.at(-1), "+5@104");
      }).pipe(run);
    }),
  );

  it.effect("reads once more what is next to the head it read, once that is deep enough", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 100 });
      const { socket, push, pushHead, sent, run } = pushing(node);
      const heads = () =>
        socket.sent.filter(({ method, params }) =>
          method === "eth_subscribe" ? params[0] === "newHeads" : method === "eth_unsubscribe",
        );
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.subscription);
        yield* until(() => sent("eth_subscribe").length === 1);
        yield* until(() => node.called("eth_getLogs").length === 17);
        yield* settled;
        // The node that pushes is one block ahead of the one that was read: it had block 100 when
        // it took the subscription, and does not push it.
        node.emit();
        node.news();
        const past = reads(node);
        for (let block = 101; block <= 130; block++) {
          node.emit(0);
          pushHead();
          push();
        }
        yield* settled;
        assert.deepStrictEqual([seen, reads(node)], [[], past]);
        assert.strictEqual(heads().length, 1);
        // 32 blocks after the head that was read
        node.emit();
        pushHead();
        push();
        yield* has(2);
        assert.sameMembers(seen as Array<string>, ["+1@100", "+2@131"]);
        assert.deepStrictEqual(reads(node), [...past, "84..115"]);
        // and the heads are not followed any more: the subscription is all that is left
        yield* until(() => heads().length === 2);
        assert.deepStrictEqual(heads()[1].params, ["0xheads"]);
      }).pipe(run);
    }),
  );

  it.effect("gives an event mined between the answer and the read once", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 100 });
      const { push, sent, answer, run } = pushing(node, { holds: true });
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.subscription);
        yield* until(() => sent("eth_subscribe").length === 1);
        // the node answers, then mines an event and pushes it, before it is read
        answer();
        node.emit();
        push();
        yield* has(1);
        node.emit();
        push();
        yield* has(2);
        yield* settled;
        // read and pushed: given once
        assert.deepStrictEqual(seen, ["+1@100", "+2@101"]);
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

  it.effect("leaves out a log that is pushed and was not asked for", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const { push, socket, sent, run } = pushing(node);
      yield* Effect.gen(function* () {
        const { seen, has } = yield* watching(Ev.subscription);
        yield* until(() => sent("eth_getLogs").length === 3);
        node.emit();
        const [log] = node.news() as ReadonlyArray<object>;
        socket.push({
          jsonrpc: "2.0",
          method: "eth_subscription",
          params: {
            subscription: "0xsub1",
            result: { ...log, address: `0x${"66".repeat(20)}` },
          },
        });
        node.emit();
        push();
        yield* has(1);
        assert.deepStrictEqual(seen, ["+2@4"]);
      }).pipe(run);
    }),
  );

  it.effect("fails when the node is over its rate: that does not say it cannot push", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const { sent, run } = pushing(node, { limits: true });
      yield* Effect.gen(function* () {
        const { fiber } = yield* watching(Ev.subscription);
        const error = yield* Effect.flip(Fiber.join(fiber));
        assert.isTrue(error._tag === "RpcError" && error.reason._tag === "RateLimited");
        assert.strictEqual(sent("eth_newFilter").length, 0);
      }).pipe(run);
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
