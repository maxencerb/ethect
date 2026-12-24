import { assert, describe, it } from "@effect/vitest";
import { Effect, Stream } from "effect";

import { Ev, RpcError, Transport, TransportError } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { noting, over, poll } from "./unit.ts";

const address = MockNode.token;

/** The ranges the node was asked for, by their first and their last block. */
const ranges = (node: MockNode.MockNode) =>
  node.called("eth_getLogs").map(([filter]) => {
    const { fromBlock, toBlock, blockHash } = filter as Record<string, string>;
    if (blockHash !== undefined) return "one block";
    const name = (block: string | undefined) => (block?.startsWith("0x") ? Number(block) : block);
    return `${name(fromBlock)}..${name(toBlock)}`;
  });

const withLogs = () => {
  const node = MockNode.make({ length: 1 });
  for (let block = 1; block < 10; block++) node.emit(block % 3 === 0 ? 1 : 0);
  return node;
};

describe("maxRange", () => {
  it.effect("Ev.logs asks for no more blocks at once, from the first request on", () =>
    Effect.gen(function* () {
      const node = withLogs();
      const events = yield* Ev.logs(Transfer, {
        address,
        fromBlock: 0n,
        toBlock: 9n,
        maxRange: 4,
      }).pipe(over(node));
      assert.deepStrictEqual(events.map(told), ["+1@3", "+2@6", "+3@9"]);
      assert.deepStrictEqual(ranges(node), ["0..3", "4..7", "8..9"]);
      // both ends are numbers: nothing else is asked
      assert.strictEqual(node.calls.length, 3);
    }),
  );

  it.effect("Ev.logs reads the number of an end that has none", () =>
    Effect.gen(function* () {
      const node = withLogs();
      const logs = (filter: Ev.Filter<typeof Transfer>) =>
        Ev.logs(Transfer, { address, maxRange: 5, ...filter }).pipe(over(node));
      assert.strictEqual((yield* logs({ fromBlock: 0n })).length, 3);
      assert.deepStrictEqual(ranges(node), ["0..4", "5..9"]);
      // the latest block alone
      assert.deepStrictEqual((yield* logs({})).map(told), ["+3@9"]);
    }),
  );

  it.effect("a node that reads fewer still says so", () =>
    Effect.gen(function* () {
      const node = withLogs();
      node.limits.maxRange = 2;
      node.limits.refusal = "query exceeds max block range 2";
      yield* Ev.logs(Transfer, { address, fromBlock: 0n, toBlock: 9n, maxRange: 6 }).pipe(
        over(node),
      );
      assert.deepStrictEqual(ranges(node), ["0..5", "0..1", "2..3", "4..5", "6..7", "8..9"]);
    }),
  );

  it.effect("a piece with too many logs is narrowed, and the next ones never pass it", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 40 });
      let refused = false;
      const once = Transport.Transport.of({
        request: (method, params) => {
          if (method !== "eth_getLogs" || refused) return node.transport.request(method, params);
          refused = true;
          return Effect.fail(RpcError.fromWire({ code: -32005, message: "too many results" }));
        },
      });
      yield* Ev.logs(Transfer, { address, fromBlock: 0n, toBlock: 39n, maxRange: 8 }).pipe(
        Effect.provideService(Transport.Transport, once),
      );
      assert.deepStrictEqual(ranges(node), [
        "0..3",
        "4..8",
        "9..14",
        "15..21",
        "22..29",
        "30..37",
        "38..39",
      ]);
    }),
  );

  it.effect("is never forgotten, unlike what a node said", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 1000 });
      node.limits.maxRange = 3;
      node.limits.refusal = "query exceeds max block range 3";
      const filter = { address, fromBlock: 0n, toBlock: 999n, maxRange: 4 } as const;
      yield* Ev.logs(Transfer, filter).pipe(over(node));
      const widths = ranges(node).map((range) => {
        const [from, to] = range.split("..").map(Number);
        return to! - from! + 1;
      });
      assert.strictEqual(Math.max(...widths), 4);
      // the node is asked for one more block again now and then, and never for more than was said
      assert.strictEqual(widths.filter((width) => width === 4).length, 4);
    }),
  );

  it.effect("Ev.pages gives pages no wider, with no refusal to learn from", () =>
    Effect.gen(function* () {
      const node = withLogs();
      node.chain.mine(8);
      const pages = yield* Ev.pages(Transfer, {
        address,
        fromBlock: 0n,
        toBlock: 9n,
        maxRange: 4,
      }).pipe(Stream.runCollect, over(node));
      assert.deepStrictEqual(
        pages.map((page) => page.toBlock),
        [1n, 5n, 9n],
      );
      assert.deepStrictEqual(ranges(node), ["0..1", ...Array(8).fill("one block")]);
    }),
  );

  it.effect("Ev.watch reads the past no wider", () =>
    Effect.gen(function* () {
      const node = withLogs();
      node.chain.mine(18);
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(
          Ev.watch(Transfer, { address, fromBlock: 0n, maxRange: 4 }),
        );
        yield* has(3);
        node.emit();
        yield* poll;
        yield* has(4);
        assert.deepStrictEqual(seen.map(told), ["+1@3", "+2@6", "+3@9", "+4@28"]);
        // the last sixteen blocks are read by their hash
        assert.deepStrictEqual(ranges(node).slice(0, 4), ["0..3", "4..7", "8..11", "one block"]);
      }).pipe(over(node));
    }),
  );

  it.effect("is a whole number of blocks, from 1 on", () =>
    Effect.gen(function* () {
      const asked = (maxRange: number) =>
        Effect.gen(function* () {
          const node = MockNode.make({ length: 3 });
          yield* Ev.logs(Transfer, { address, fromBlock: 0n, toBlock: 2n, maxRange }).pipe(
            over(node),
          );
          return ranges(node);
        });
      assert.deepStrictEqual(yield* asked(2.9), ["0..1", "2..2"]);
      assert.deepStrictEqual(yield* asked(1), ["0..0", "1..1", "2..2"]);
      // what is no number of blocks is no limit: an environment variable left empty is 0
      for (const none of [Number(""), 0.5, -1]) {
        assert.deepStrictEqual(yield* asked(none), ["0..2"]);
      }
      assert.deepStrictEqual(yield* asked(Number.POSITIVE_INFINITY), ["0..2"]);
      assert.deepStrictEqual(yield* asked(Number.NaN), ["0..2"]);
    }),
  );

  it.effect("is named by the failure of a node that ran out of time over a range", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 10 });
      const answering = (answer: Effect.Effect<never, Transport.Error>) =>
        Transport.Transport.of({
          request: (method, params) =>
            method === "eth_getLogs" ? answer : node.transport.request(method, params),
        });
      const status = (status: number) =>
        new TransportError.TransportError({
          reason: { _tag: "HttpStatus", status, body: "" },
          message: `node.test answered with HTTP status ${status}`,
        });
      const failing = (error: Transport.Error, toBlock = 9n) =>
        Ev.logs(Transfer, { address, fromBlock: 0n, toBlock }).pipe(
          Effect.provideService(Transport.Transport, answering(Effect.fail(error))),
          Effect.flip,
        );
      const late = new TransportError.TransportError({
        reason: { _tag: "Timeout" },
        message: "node.test did not answer eth_getLogs within 30s",
      });
      for (const error of [late, status(504), status(524)]) {
        const failure = yield* failing(error);
        assert.strictEqual(failure._tag, "TransportError");
        assert.deepStrictEqual("reason" in failure && failure.reason, error.reason);
        assert.isTrue(failure.message.startsWith(error.message));
        assert.include(failure.message, "`maxRange`");
        // one block cannot be fewer
        assert.strictEqual(yield* failing(error, 0n), error);
      }
      const down = status(503);
      assert.strictEqual(yield* failing(down), down);
    }),
  );
});
