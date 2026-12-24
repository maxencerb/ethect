import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Schema } from "effect";
import { TestClock } from "effect/testing";
import { readFileSync } from "node:fs";
import { base, optimism, unichain } from "../../src/chains.ts";
import { type Hash, Transport } from "../../src/index.ts";
import { Deposit } from "../../src/op-stack.ts";
import { Receipt } from "../../src/rpc.ts";
import * as MockChain from "../harness/mockChain.ts";

const chains = { base, optimism, unichain };

/**
 * Deposits of 2026-12-24: the receipt of Ethereum, and the transactions of the L2 its node gave
 * for them. Some are of ether, the others of tokens.
 */
const recorded = (
  JSON.parse(
    readFileSync(new URL("../fixtures/op-stack/deposits.json", import.meta.url), "utf8"),
  ) as ReadonlyArray<{
    readonly chain: keyof typeof chains;
    readonly receipt: unknown;
    readonly arrived: ReadonlyArray<{ readonly hash: Hash.Hash; readonly from: string }>;
  }>
).map(({ receipt, chain, arrived }) => ({
  name: chain,
  chain: chains[chain],
  arrived,
  receipt: Schema.decodeUnknownSync(Receipt.schema)(receipt),
}));

describe("Deposit.of", () => {
  it.each(recorded)("gives the hash $name has the deposit under", ({ chain, receipt, arrived }) => {
    const deposits = Deposit.of(chain, receipt);
    assert.isAbove(arrived.length, 0);
    assert.deepStrictEqual(deposits, {
      _tag: "Transactions",
      hashes: arrived.map(({ hash }) => hash),
      from: arrived[0]!.from as typeof deposits.from,
      chainId: chain.id,
    });
  });

  it("gives no hash for a receipt with no deposit to the chain", () => {
    for (const { chain, receipt } of recorded) {
      const others = Object.values(chains).filter((other) => other !== chain);
      for (const other of others) assert.deepStrictEqual(Deposit.of(other, receipt).hashes, []);
    }
  });
});

describe("Deposit.wait", () => {
  // `Tx.wait` gives up on a hash no node knows. A deposit is known to come
  it.effect("goes on for as long as the node of the L2 does not know the deposit", () =>
    Effect.gen(function* () {
      const [{ chain, receipt }] = recorded as [(typeof recorded)[number]];
      const deposits = Deposit.of(chain, receipt);
      const node = MockChain.make({ chainId: chain.id, length: 10, blockTime: 2 });
      let arrived = false;
      const transport = Transport.Transport.of({
        request: (method, params) =>
          Effect.sync(() => {
            switch (method) {
              case "eth_getTransactionReceipt":
                return arrived ? wire : null;
              case "eth_getTransactionByHash":
                return null;
              default:
                return node.answer(method, params as ReadonlyArray<unknown>);
            }
          }),
      });
      const [hash] = deposits.hashes;
      const wire = {
        ...Schema.encodeSync(Receipt.schema)(receipt),
        transactionHash: hash,
        blockNumber: "0x5",
        blockHash: node.wireAt(5).hash,
      };
      const waiting = yield* Deposit.wait(deposits).pipe(
        Effect.provideService(Transport.Transport, transport),
        Effect.forkChild,
      );
      // ten minutes of blocks in which nobody has heard of it
      for (let minute = 0; minute < 10; minute++) {
        node.mine(30);
        yield* TestClock.adjust("1 minute");
      }
      assert.isUndefined(waiting.pollUnsafe());
      arrived = true;
      node.mine();
      yield* TestClock.adjust("1 minute");
      const [first] = yield* Fiber.join(waiting);
      assert.strictEqual(first!.transactionHash, hash);
    }),
  );
});
