import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Erc20, Ev, Transport } from "../../src/index.ts";
import * as MockNode from "./mockNode.ts";
import { over } from "./unit.ts";

/** Block 10 changes between the check of the hash and the request for logs. */
const changing = () => {
  const node = MockNode.make({ length: 10 });
  node.emit();
  const blockHash = node.chain.at().hash;
  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.suspend(() => {
        if (method === "eth_getLogs") {
          node.reorg(1, 0);
          node.emit();
        }
        return node.transport.request(method, params);
      }),
  });
  return { node, blockHash, provide: over({ ...node, transport }) };
};

describe("Ev.logs when a block changes while its logs are read", () => {
  it.effect("still asks by hash after checking that the block is canonical", () =>
    Effect.gen(function* () {
      const { node, blockHash, provide } = changing();
      const logs = yield* Ev.logs(Erc20.Transfer, {
        fromBlock: { blockHash },
        toBlock: { blockHash, requireCanonical: true },
      }).pipe(provide);
      assert.deepStrictEqual(
        logs.map((event) => event.value),
        [1n],
      );
      assert.deepStrictEqual(
        node.called("eth_getLogs").map(([filter]) => filter),
        [{ blockHash, topics: [MockNode.transfer] }],
      );
    }),
  );

  it.effect("refuses a range with the logs of the block that took its place", () =>
    Effect.gen(function* () {
      const { blockHash, provide } = changing();
      const result = yield* Effect.result(
        Ev.logs(Erc20.Transfer, { fromBlock: 9n, toBlock: { blockHash } }),
      ).pipe(provide);
      assert.strictEqual(result._tag, "Failure");
      if (result._tag === "Failure") assert.include(result.failure.message, blockHash);
    }),
  );
});
