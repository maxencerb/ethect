import { assert, describe } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { Ev, Transport } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { it, over } from "./unit.ts";

/** A node whose answers for logs a test rewrites. */
const answering = (
  node: MockNode.MockNode,
  rewrite: (logs: ReadonlyArray<object>) => ReadonlyArray<object>,
) =>
  over({
    transport: Transport.Transport.of({
      request: (method, params) =>
        Effect.map(node.transport.request(method, params), (answer) =>
          method === "eth_getLogs" ? rewrite(answer as ReadonlyArray<object>) : answer,
        ),
    }),
  } as never);

/** Twenty blocks before the head that hold two transfers each: some are read by number, some by hash. */
const filled = () => {
  const node = MockNode.make({ length: 1 });
  for (let block = 0; block < 20; block++) node.emit(2);
  return node;
};
const each = Array.from({ length: 40 }, (_, index) => `+${index + 1}@${1 + Math.floor(index / 2)}`);

const read = {
  "Ev.logs": Effect.map(Ev.logs(Transfer, { address: MockNode.token, fromBlock: 0n }), (events) =>
    events.map(told),
  ),
  "Ev.pages": Ev.pages(Transfer, { address: MockNode.token, fromBlock: 0n, toBlock: 20n }).pipe(
    Stream.flatMap(({ events }) => Stream.fromIterable(events)),
    Stream.map(told),
    Stream.runCollect,
  ),
  "Ev.watch": Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(
    Stream.map(told),
    Stream.take(40),
    Stream.runCollect,
  ),
};

describe("logs a node gives twice", () => {
  for (const [name, events] of Object.entries(read)) {
    it.effect(`${name} gives each once`, () =>
      Effect.gen(function* () {
        const doubled = events.pipe(
          answering(filled(), (logs) => logs.flatMap((log) => [log, log])),
        );
        assert.deepStrictEqual(yield* doubled, each);
        const again = events.pipe(answering(filled(), (logs) => [...logs, ...logs]));
        assert.deepStrictEqual(yield* again, each);
      }),
    );

    // some nodes count the logs of a transaction, and not those of a block
    it.effect(`${name} keeps two logs with one index, of two transactions of a block`, () =>
      Effect.gen(function* () {
        const counted = events.pipe(
          answering(filled(), (logs) => logs.map((log) => ({ ...log, logIndex: "0x0" }))),
        );
        assert.deepStrictEqual(yield* counted, each);
      }),
    );

    it.effect(
      `${name} keeps two logs with one index and one transaction that do not hold the same`,
      () =>
        Effect.gen(function* () {
          const same = { logIndex: "0x0", transactionHash: `0x${"11".repeat(32)}` };
          const counted = events.pipe(
            answering(filled(), (logs) => logs.map((log) => ({ ...log, ...same }))),
          );
          assert.deepStrictEqual(yield* counted, each);
        }),
    );
  }
});
