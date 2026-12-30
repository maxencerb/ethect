import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { type Hash, Transport, Tx } from "../../src/index.ts";
import { silent } from "../harness/taking.ts";
import { settled } from "../harness/waits.ts";
import { Alice, alice, ANVIL, bob, pay } from "../signer/local/kit.ts";
import * as Ledger from "../signer/local/ledger.ts";
import { scripted } from "./kit.ts";

// A node that takes `eth_subscribe` and pushes no head: a wait that counts blocks looks at those of
// `Block.watch`, which asks for them then. The blocks are 12 s apart.

const payment = pay(bob.address, 7n);

/** How far below the head the block of a tag is. */
const depths: Readonly<Record<string, bigint>> = { safe: 3n, finalized: 6n };

/** The node gives the blocks of "safe" and "finalized". */
const tagged = Effect.updateService(Transport.Transport, ({ request }) => ({
  request: (method, params) => {
    const [block, whole] = params as readonly [string, boolean];
    const depth = method === "eth_getBlockByNumber" ? depths[block] : undefined;
    if (depth === undefined) return request(method, params);
    return Effect.flatMap(request("eth_blockNumber", []), (head) =>
      request(method, [`0x${(BigInt(head as string) - depth).toString(16)}`, whole]),
    );
  },
}));

/** Runs over the node, which mines a block each 12 s, and says how many came before it ended. */
const blocksUntil = <A, E>(
  node: ReturnType<typeof Ledger.make>,
  effect: Effect.Effect<A, E, Transport.Transport>,
) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect.pipe(tagged, silent, node.provide));
    yield* settled;
    let blocks = 0;
    while (fiber.pollUnsafe() === undefined && blocks < 100) {
      node.mine();
      blocks += 1;
      yield* TestClock.adjust("12 seconds");
      yield* settled;
    }
    assert.isBelow(blocks, 100, "it never ends");
    return { blocks, ended: yield* Fiber.join(fiber) };
  });

/** How deep, and the block after the send at which that is so. The first one has the payment. */
const depth = [
  { confirmations: 1, blocks: 1 },
  { confirmations: 3, blocks: 3 },
  { confirmations: "safe", blocks: 4 },
  { confirmations: "finalized", blocks: 7 },
] as const;

describe("a node that takes a subscription and pushes no head", { concurrent: true }, () => {
  it.effect.each(depth)("Tx.send, confirmations $confirmations", ({ confirmations, blocks }) =>
    Effect.gen(function* () {
      const node = Ledger.make();
      const sent = yield* blocksUntil(
        node,
        Tx.send(payment, { confirmations }).pipe(Effect.provide(Alice)),
      );
      assert.strictEqual(sent.ended.status, "success");
      assert.strictEqual(sent.blocks, blocks);
      assert.strictEqual(node.sent.length, 1);
    }),
  );

  it.effect.each(depth)("Tx.wait of a hash, confirmations $confirmations", (each) =>
    Effect.gen(function* () {
      const node = Ledger.make();
      const pending = yield* Tx.submit(payment).pipe(Effect.provide(Alice), node.provide);
      const { hashes } = pending as Tx.Transactions;
      const { confirmations } = each;
      const { ended, blocks } = yield* blocksUntil(node, Tx.wait(hashes[0]!, { confirmations }));
      assert.strictEqual(ended.transactionHash, hashes[0]);
      assert.strictEqual(blocks, each.blocks);
    }),
  );

  it.effect.each(depth)("Tx.wait of the handle of a wallet, confirmations $confirmations", (each) =>
    Effect.gen(function* () {
      const node = Ledger.make();
      const pending = yield* Tx.submit(payment).pipe(Effect.provide(Alice), node.provide);
      const [hash] = (pending as Tx.Transactions).hashes as readonly [Hash.Hash];
      const wallet = scripted({
        // the wallet says it is in a block once it is in one
        status: () =>
          Effect.sync(() =>
            node.isWaiting()
              ? { _tag: "Pending" }
              : { _tag: "Included", status: "success", atomic: true, hashes: [hash] },
          ),
      });
      const handle: Tx.Handle = {
        _tag: "Handle",
        kind: "eip5792",
        id: "0xfeed",
        from: alice.address,
        chainId: ANVIL,
      };
      const { confirmations } = each;
      const { ended, blocks } = yield* blocksUntil(
        node,
        Tx.wait(handle, { confirmations }).pipe(wallet.provide),
      );
      assert.strictEqual(ended.length, 1);
      assert.strictEqual(blocks, each.blocks);
    }),
  );
});
