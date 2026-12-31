import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Eip1193, Tx } from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";
import { Alice, bob, pay } from "../signer/local/kit.ts";
import { table } from "./table.ts";

// One key is one payment. A signer with a key of the program makes a transaction of each call: of two,
// the first can be made and the second revert. A key that is free again then would have the first one
// paid twice, by whoever asks for the list again.

describe("Tx.sendOnce of several calls, with a key that makes a transaction of each", () => {
  /** A node where the payment of 2 wei reverts the first time, and what each payment came to. */
  const begin = () => {
    const paid = { 1: 0, 2: 0 };
    let isFirst = true;
    const node = MockProvider.make(
      MockProvider.node({
        outcome: ({ value }) =>
          Effect.sync(() => {
            const reverts = value === 2n && isFirst;
            if (reverts) isFirst = false;
            else paid[Number(value) as 1 | 2]++;
            return { status: reverts ? ("reverted" as const) : ("success" as const) };
          }),
      }),
    );
    const { rows, Table } = table();
    const provide = Effect.provide([Table, Alice, Eip1193.layer(node)]);
    const sent = () => node.requests.filter(({ method }) => method === "eth_sendRawTransaction");
    return { paid, rows, provide, sent };
  };
  const payments = [pay(bob.address, 1n), pay(bob.address, 2n)];
  const fields = { gas: 21_000n };

  for (const batch of ["auto", "atomic", "never"] as const) {
    it.effect(`batch: "${batch}": it is refused, and nothing is signed or kept`, () => {
      const { rows, provide, sent } = begin();
      return Effect.gen(function* () {
        const error = yield* Effect.flip(
          Tx.sendOnce(payments, { key: "invoice-7", batch, fields }),
        );
        assert(error._tag === "TxUnsupported");
        assert.strictEqual(error.reason._tag, "Atomic");
        assert.include(error.message, "Give each call a key of its own");
        assert.isTrue(Tx.isUnsent(error));
        assert.deepStrictEqual([sent().length, rows.size], [0, 0]);
      }).pipe(provide);
    });
  }

  it.effect(
    "each under a key of its own: the one that reverted is paid again, and no other",
    () => {
      const { paid, rows, provide } = begin();
      const payAll = Effect.forEach(payments, (payment) =>
        Tx.sendOnce(payment, { key: `payout-${payment.value}`, fields }),
      );
      return Effect.gen(function* () {
        const error = yield* Effect.flip(payAll);
        assert.strictEqual(error._tag, "TxReverted");
        assert.deepStrictEqual([...rows.keys()], ["payout-1"]);
        const receipts = yield* payAll;
        assert.deepStrictEqual(yield* payAll, receipts);
        assert.strictEqual(receipts.length, 2);
        assert.deepStrictEqual(paid, { 1: 1, 2: 1 });
      }).pipe(provide);
    },
  );
});
