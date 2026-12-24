import { readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Address, type Hash, Transport } from "../../src/index.ts";
import { takerOf } from "../../src/tx/wait/replaced.ts";

/** What a client answered, as it was recorded. */
const recorded = (name: string) => {
  const text = readFileSync(new URL(`../fixtures/clients/${name}`, import.meta.url), "utf8");
  return JSON.parse(
    text
      .split("\n")
      .find((line) => line.startsWith("<< "))!
      .slice(3),
  ).result;
};

const ANOTHER = `0x${"11".repeat(32)}` as Hash.Hash;

describe("a frame transaction in a block, as the one that took a nonce", () => {
  for (const client of ["geth", "reth", "ethrex"]) {
    it.effect(`in the shape of ${client}`, () =>
      Effect.gen(function* () {
        const block = recorded("reth/eth_getBlockByNumber-frames.io");
        const transaction = recorded(`${client}/eth_getTransactionByHash-frames.io`);
        const node = Transport.Transport.of({
          request: (method, params) =>
            Effect.sync(() => {
              if (method === "eth_getBlockByNumber") {
                return { ...block, transactions: [transaction] };
              }
              assert.strictEqual(method, "eth_getTransactionCount");
              return BigInt((params as ReadonlyArray<string>)[1]!) >= BigInt(block.number)
                ? "0x1"
                : "0x0";
            }),
        });
        const head = {
          number: BigInt(block.number),
          hash: block.hash,
          parentHash: block.parentHash,
          timestamp: BigInt(block.timestamp),
        };
        const sent = { from: Address.makeUnsafe(transaction.from), nonce: 0 };
        for (const hash of [ANOTHER, transaction.hash]) {
          const taker = yield* takerOf(hash, sent, undefined, head).pipe(
            Effect.provideService(Transport.Transport, node),
          );
          assert.strictEqual(
            "transaction" in taker ? taker.transaction?.hash : undefined,
            transaction.hash,
          );
        }
      }),
    );
  }
});
