/** The bytes of a deposit transaction, read back, beside viem. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { keccak256, toRlp } from "viem";
import { parseTransaction, serializeTransaction } from "viem/op-stack";
import { type Address, Hash, Hex } from "../../src/index.ts";
import { Deposit } from "../../src/op-stack.ts";
import { Whole } from "../crypto/keys.ts";
import { recorded } from "./deposits.ts";

const Uint = (bits: number) =>
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 2n ** BigInt(bits) - 1n }));

const source = `0x${"11".repeat(32)}` as const;
const from = `0x${"aa".repeat(20)}` as const;
const to = `0x${"bb".repeat(20)}` as const;

/** The items of a deposit of 5 wei, each as the bytes a node writes. */
const items = [source, from, to, "0x05", "0x05", "0x5208", "0x", "0x"] as const;

/** Those bytes with one item replaced. */
const deposit = (index?: number, item: Hex.Hex | ReadonlyArray<Hex.Hex> = "0x"): Hex.Hex =>
  Hex.concat(["0x7e", toRlp(items.map((each, at) => (at === index ? item : each)) as never)]);

const refusal = (raw: string) =>
  Effect.map(
    Effect.flip(Deposit.parse(raw as Hex.Hex)),
    ({ reason, message }) => `${reason._tag}: ${message}`,
  );

describe("Deposit.parse", () => {
  it.effect.each(recorded)("reads what a deposit of $name is, from its bytes", (recording) =>
    Effect.gen(function* () {
      for (const written of Deposit.transactions(recording.chain, recording.receipt)) {
        assert.deepStrictEqual(yield* Deposit.parse(written.serialized), written);
      }
    }),
  );

  it.effect.prop(
    "reads what viem writes, as viem reads it",
    {
      sourceHash: Hex.sized(32),
      from: Hex.sized(20),
      to: Schema.NullOr(Hex.sized(20)),
      mint: Uint(256),
      value: Uint(256),
      gas: Uint(64),
      input: Whole,
    },
    ({ to, input, ...fields }) =>
      Effect.gen(function* () {
        const raw = serializeTransaction({
          type: "deposit",
          ...fields,
          ...(to && { to }),
          data: input,
          isSystemTx: false,
        });
        const read = yield* Deposit.parse(raw);
        assert.deepStrictEqual(read, {
          type: "0x7e",
          hash: keccak256(raw) as Hash.Hash,
          sourceHash: fields.sourceHash as Hash.Hash,
          from: fields.from as Address.Address,
          ...(to && { to: to as Address.Address }),
          mint: fields.mint,
          value: fields.value,
          gas: fields.gas,
          isSystemTx: false,
          input,
          serialized: raw,
        });
        // viem leaves out what is zero or empty
        const viem = parseTransaction(raw) as Extract<
          ReturnType<typeof parseTransaction>,
          { type?: "deposit" }
        >;
        assert.deepStrictEqual(
          [viem.sourceHash, viem.from, viem.to ?? undefined, viem.mint ?? 0n, viem.value ?? 0n],
          [read.sourceHash, read.from, read.to, read.mint, read.value],
        );
        assert.deepStrictEqual([viem.gas ?? 0n, viem.data ?? "0x"], [read.gas, read.input]);
      }),
  );

  it.effect("tells a transaction of the system, and hex in either case", () =>
    Effect.gen(function* () {
      assert.isTrue((yield* Deposit.parse(deposit(6, "0x01"))).isSystemTx);
      const upper = `0x${deposit().slice(2).toUpperCase()}` as Hex.Hex;
      assert.deepStrictEqual(yield* Deposit.parse(upper), yield* Deposit.parse(deposit()));
    }),
  );

  it.effect("refuses what a node would not write, and names the field", () =>
    Effect.gen(function* () {
      const long = `0x${"01".repeat(33)}` as const;
      for (const [index, item, said] of [
        [0, "0x11", "sourceHash is 1 bytes, and not 32"],
        [1, "0x", "from is 0 bytes, and not 20"],
        [2, "0xbb", "to is 1 bytes, and not 20"],
        [3, "0x0005", "mint is a number that starts with a zero byte"],
        [3, long, "mint is a number of 33 bytes: 32 is the most"],
        [4, "0x00", "value is a number that starts with a zero byte"],
        [5, `0x${"01".repeat(9)}`, "gas is a number of 9 bytes: 8 is the most"],
        [6, "0x02", "isSystemTx is 2, and not 0 or 1"],
        [6, "0x00", "isSystemTx is a number that starts with a zero byte"],
        [7, ["0x12"], "input is a list"],
      ] as const) {
        assert.strictEqual(yield* refusal(deposit(index, item)), `InvalidBytes: ${said}`);
      }

      const list = (all: ReadonlyArray<Hex.Hex>) => Hex.concat(["0x7e", toRlp(all as never)]);
      assert.strictEqual(
        yield* refusal(list(items.slice(0, 7))),
        "InvalidBytes: A deposit is a list of 8. These are a list of 7",
      );
      assert.include(yield* refusal(list([...items, "0x"])), "a list of 9");
      assert.include(yield* refusal("0x7e80"), "These are bytes");
      assert.include(yield* refusal("0x"), "There are no bytes to read");
      assert.include(yield* refusal("0x7"), "two digits for each byte");
      assert.include(yield* refusal("7e"), "two digits for each byte");

      const signed = yield* refusal("0x02c0");
      assert.include(signed, "UnsupportedType: The bytes start with 0x02");
      assert.include(signed, "Transaction.parse");
    }),
  );

  it.effect("refuses the bytes cut at any place, and those that go on", () =>
    Effect.gen(function* () {
      const raw = deposit();
      for (let end = 4; end < raw.length; end += 2) {
        assert.match(yield* refusal(raw.slice(0, end)), /^InvalidBytes: /);
      }
      assert.match(yield* refusal(`${raw}00`), /^InvalidBytes: /);
    }),
  );

  it.effect.prop("gives a deposit or a failure for any bytes, and never dies", [Whole], ([raw]) =>
    Effect.gen(function* () {
      const read = yield* Effect.option(Deposit.parse(Hex.concat(["0x7e", raw])));
      if (read._tag === "Some") {
        assert.strictEqual(
          read.value.hash,
          Hash.keccak256(yield* Hex.toBytes(read.value.serialized)),
        );
      }
    }),
  );
});
