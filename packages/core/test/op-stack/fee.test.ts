import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";
import { readFileSync } from "node:fs";
import { Fee } from "../../src/op-stack.ts";
import { Receipt } from "../../src/rpc.ts";

/**
 * Receipts of Base, OP Mainnet and Unichain as their nodes gave them on 2026-12-24, each with
 * what the account that sent it had less after its block than before, the value it sent left
 * out. The last one of each chain is a deposit, which pays for nothing. That of Unichain Sepolia
 * is of the transaction its sequencer adds at the end of a block, which nobody sent.
 */
const recorded = (
  JSON.parse(
    readFileSync(new URL("../fixtures/op-stack/paid.json", import.meta.url), "utf8"),
  ) as ReadonlyArray<{ readonly chain: string; readonly spent: string; readonly receipt: unknown }>
).map(({ receipt, ...rest }) => ({
  ...rest,
  receipt: Schema.decodeUnknownSync(Receipt.schema)(receipt),
}));

describe("Fee.paid", () => {
  it.each(recorded)("is what left the account of the sender on $chain", ({ spent, receipt }) => {
    const { execution, l1, operator, total } = Fee.paid(receipt);
    assert.strictEqual(total, BigInt(spent));
    assert.strictEqual(execution + l1 + operator, total);
    if (receipt.type !== "0x7e" && receipt.type !== "0x7d") assert.isAbove(Number(l1), 0);
  });

  const [{ receipt }] = recorded as [(typeof recorded)[number]];

  it("reads the two numbers of the operator by the fork the receipt is of", () => {
    const charged = { ...receipt, operatorFeeScalar: 2_500n, operatorFeeConstant: 7n };
    // since Jovian, a hundred units per gas and per unit of the scalar
    assert.strictEqual(Fee.paid(charged).operator, receipt.gasUsed * 250_000n + 7n);
    // before it, a millionth: the receipts have no `daFootprintGasScalar`
    const { daFootprintGasScalar: _, ...before } = charged;
    assert.strictEqual(Fee.paid(before).operator, (receipt.gasUsed * 2_500n) / 1_000_000n + 7n);
  });

  it.each(["0x7e", "0x7d"] as const)("charges nothing of the operator to a %s", (type) => {
    // the receipt holds the two numbers all the same: they are the same in the whole block
    const free = { ...receipt, type, operatorFeeScalar: 2_500n, operatorFeeConstant: 7n };
    assert.strictEqual(Fee.paid(free).operator, 0n);
  });

  it("is the cost of the gas alone on a chain that is not of the stack", () => {
    const { l1Fee: _, daFootprintGasScalar: __, ...elsewhere } = receipt;
    const execution = receipt.gasUsed * receipt.effectiveGasPrice!;
    assert.deepStrictEqual(Fee.paid(elsewhere), {
      execution,
      l1: 0n,
      operator: 0n,
      total: execution,
    });
  });
});
