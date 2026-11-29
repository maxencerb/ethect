import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Anvil, Eth, Txpool } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";

anvil("txpool", (it) => {
  it.effect("shows the pending and the queued transactions", () =>
    Effect.gen(function* () {
      const [first, second, third] = yield* Eth.accounts();
      assert.deepStrictEqual(yield* Txpool.status(), { pending: 0, queued: 0 });

      yield* Anvil.setAutomine(false);
      const request = { from: first!, to: second!, value: 1n };
      const next = yield* Eth.sendTransaction(request);
      // a nonce with a gap before it waits in the queue
      const later = yield* Eth.sendTransaction({ ...request, nonce: 5 });
      const legacy = yield* Eth.sendTransaction({
        from: second!,
        to: first!,
        value: 2n,
        gasPrice: yield* Eth.gasPrice(),
      });
      assert.deepStrictEqual(yield* Txpool.status(), { pending: 2, queued: 1 });

      const content = yield* Txpool.content();
      assert.sameMembers(Object.keys(content.pending), [first!, second!]);
      assert.deepStrictEqual(Object.keys(content.queued), [first!]);
      assert.deepStrictEqual(content.pending[first!]![0], yield* Eth.getTransactionByHash(next));
      assert.strictEqual(content.queued[first!]![5]!.hash, later);
      assert.strictEqual(content.pending[second!]![0]!.hash, legacy);
      assert.strictEqual(content.pending[second!]![0]!.type, "legacy");

      assert.deepStrictEqual(yield* Txpool.contentFrom(first!), {
        pending: content.pending[first!]!,
        queued: content.queued[first!]!,
      });
      assert.deepStrictEqual(yield* Txpool.contentFrom(third!), { pending: {}, queued: {} });

      const summary = /^0x[0-9a-f]{40}: \d+ wei \+ 21000 gas × \d+ wei$/;
      const inspect = yield* Txpool.inspect();
      assert.match(inspect.pending[first!]![0]!, summary);
      assert.match(inspect.pending[second!]![0]!, summary);
      assert.match(inspect.queued[first!]![5]!, summary);
      assert.isTrue(inspect.pending[second!]![0]!.startsWith(`${first!}: 2 wei`));

      yield* Anvil.mine();
      assert.deepStrictEqual(yield* Txpool.status(), { pending: 0, queued: 1 });
    }),
  );
});
