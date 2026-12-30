import { assert, describe, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { Erc20, Ev } from "../../src/index.ts";
import { hashOf } from "../harness/mockChain.ts";
import * as MockNode from "./mockNode.ts";
import { answering, over } from "./unit.ts";

const { Transfer } = Erc20;

/**
 * Block 10 held the transfer 1, and block 11 holds none. A reorg replaced both: block 10 holds the
 * transfers 2 and 3 now. The node still answers for the blocks of before by their hash, as Geth does.
 */
const replaced = () => {
  const node = MockNode.make({ length: 10 });
  node.emit();
  const before = { blockHash: node.chain.at().hash };
  node.chain.mine();
  node.reorg(2, 0);
  node.emit(2);
  node.chain.mine();
  return { node, before, now: { blockHash: node.chain.at(10).hash } };
};
const values = (events: ReadonlyArray<{ readonly value: bigint }>) =>
  events.map(({ value }) => Number(value));
const message =
  `Block ${hashOf(10)} is not on the chain any more: block 10 is ${hashOf(10, 1)} now` as const;

describe("a block named by its hash, that a reorg replaced", () => {
  it.effect("Ev.logs gives the events of that block, and none of the one in its place", () =>
    Effect.gen(function* () {
      const { node, before, now } = replaced();
      const of = (block: typeof before) =>
        Ev.logs(Transfer, { address: MockNode.token, fromBlock: block, toBlock: block }).pipe(
          over(node),
        );
      assert.deepStrictEqual(values(yield* of(before)), [1]);
      assert.deepStrictEqual(values(yield* of(now)), [2, 3]);
      // each is one request, for the block as it was named
      assert.deepStrictEqual(
        node.calls.map(([method, asked]) => [method, (asked as typeof before).blockHash]),
        [
          ["eth_getLogs", before.blockHash],
          ["eth_getLogs", now.blockHash],
        ],
      );
    }),
  );

  it.effect("Ev.logs fails over a range that starts or ends with it", () =>
    Effect.gen(function* () {
      const { node, before, now } = replaced();
      const address = MockNode.token;
      for (const range of [
        { fromBlock: before },
        { fromBlock: 0n, toBlock: before },
        { fromBlock: before, toBlock: now },
        // the program wants it on the chain
        { fromBlock: before, toBlock: { ...before, requireCanonical: true } },
      ]) {
        const error = yield* Effect.flip(Ev.logs(Transfer, { address, ...range })).pipe(over(node));
        assert.deepStrictEqual([error._tag, error.message], ["TransportError", message]);
      }
      assert.deepStrictEqual(node.called("eth_getLogs"), []);
      const range = yield* Ev.logs(Transfer, { address, fromBlock: now }).pipe(over(node));
      assert.deepStrictEqual(values(range), [2, 3]);
    }),
  );

  it.effect("Ev.watch and Ev.pages do not start from it", () =>
    Effect.gen(function* () {
      const { node, before } = replaced();
      const from = { address: MockNode.token, fromBlock: before };
      const watch = Stream.runHead(Ev.watch(Transfer, from));
      const pages = Stream.runHead(Ev.pages(Transfer, from));
      for (const start of [Effect.asVoid(watch), Effect.asVoid(pages)]) {
        const error = yield* Effect.flip(start).pipe(over(node));
        assert.deepStrictEqual([error._tag, error.message], ["TransportError", message]);
      }
    }),
  );

  it.effect("Ev.logs fails when the node gives the logs of another block for a hash", () =>
    Effect.gen(function* () {
      const { node, before } = replaced();
      const other = yield* Ev.logs(Transfer, { address: MockNode.token, fromBlock: 10n }).pipe(
        over(node),
      );
      const wrong = other.map(({ log }) => ({
        ...log,
        blockNumber: "0xa",
        logIndex: `0x${log.logIndex.toString(16)}`,
        transactionIndex: "0x0",
      }));
      const error = yield* Effect.flip(
        Ev.logs(Transfer, { address: MockNode.token, fromBlock: before, toBlock: before }),
      ).pipe(answering(node, "eth_getLogs", () => wrong));
      assert.deepStrictEqual(
        [error._tag, error.message],
        [
          "TransportError",
          `The node was asked for the logs of block ${before.blockHash}, and gave those of another one`,
        ],
      );
    }),
  );
});
