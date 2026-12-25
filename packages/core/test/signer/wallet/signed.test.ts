import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  hexToBytes,
  parseTransaction,
  serializeTransaction,
  type TransactionSerializable,
} from "viem";
import { Hex } from "../../../src/index.ts";
import * as Signed from "../../../src/signer/wallet/signed.ts";
import { accounts } from "../../crypto/keys.ts";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const Uint256 = Schema.BigInt.check(
  Schema.isBetweenBigInt({ minimum: 0n, maximum: 2n ** 256n - 1n }),
);

/** What a transaction of any type is made of. */
const Fields = Schema.Struct({
  chainId: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_SAFE })),
  nonce: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_SAFE })),
  gas: Uint256,
  to: Schema.UndefinedOr(Hex.sized(20)),
  value: Uint256,
  // any length: the nonce of a legacy transaction is read past it
  data: Hex.schema,
  fee: Uint256,
  accessList: Schema.Array(
    Schema.Struct({ address: Hex.sized(20), storageKeys: Schema.Array(Hex.sized(32)) }),
  ),
});

/** One transaction of each type viem signs from the same fields. */
const ofEachType = ({ accessList, fee, ...call }: typeof Fields.Type) =>
  [
    { ...call, type: "legacy", gasPrice: fee },
    { ...call, type: "eip2930", gasPrice: fee, accessList },
    { ...call, type: "eip1559", maxFeePerGas: fee, accessList },
    {
      ...call,
      // it cannot create a contract
      to: call.to ?? accounts[2]!.address,
      type: "eip7702",
      maxFeePerGas: fee,
      accessList,
      authorizationList: [
        { address: accounts[1]!.address, chainId: 1, nonce: 3, r: "0x01", s: "0x02", yParity: 0 },
      ],
    },
  ] as ReadonlyArray<TransactionSerializable>;

const sign = (transaction: TransactionSerializable) =>
  Effect.promise(() => accounts[0]!.viem.signTransaction(transaction));

const read = (raw: Hex.Hex) => Signed.read(hexToBytes(raw));

describe("reading what a wallet signed", () => {
  it.effect.prop(
    "finds the nonce and the chain viem finds, in a transaction of any type",
    [Fields],
    ([fields]) =>
      Effect.gen(function* () {
        for (const transaction of ofEachType(fields)) {
          const raw = yield* sign(transaction);
          const { chainId, nonce } = parseTransaction(raw);
          assert.deepStrictEqual(read(raw), { nonce: nonce!, chainId }, transaction.type);
          // the same without its signature is not what was asked of the wallet
          assert.strictEqual(read(serializeTransaction(transaction)), "unsigned");
        }
      }),
  );

  it.effect("reads past data of every length class, and a first nonce", () =>
    Effect.gen(function* () {
      // 55 bytes fit a short string, 56 need a length, and so do 256 and 65536 with a longer one
      for (const size of [0, 1, 55, 56, 255, 256, 65_535, 65_536]) {
        const data = `0x${"ab".repeat(size)}` as Hex.Hex;
        const legacy = { type: "legacy", chainId: 31337, nonce: 0, gasPrice: 1n, data } as const;
        assert.deepStrictEqual(read(yield* sign(legacy)), { nonce: 0, chainId: 31337 }, `${size}`);
      }
    }),
  );

  it.effect("finds no chain in a legacy transaction signed for none", () =>
    Effect.gen(function* () {
      // before EIP-155: `v` is 27 or 28, and says no chain
      const raw = yield* sign({ type: "legacy", nonce: 9, gasPrice: 1n });
      assert.strictEqual(parseTransaction(raw).chainId, undefined);
      assert.deepStrictEqual(read(raw), { nonce: 9, chainId: undefined });
    }),
  );

  it("reads a type only one chain has, as one that starts with its chain and its nonce", () => {
    // Celo's 0x7b: nothing is known of what follows, its signature included
    assert.deepStrictEqual(read("0x7bc482a4ec05"), { nonce: 5, chainId: 42220 });
  });

  it("says unsigned of a transaction whose signature is empty, or was never there", () => {
    const legacy = { type: "legacy", nonce: 9, gasPrice: 1n } as const;
    assert.strictEqual(read(serializeTransaction({ ...legacy, chainId: 1 })), "unsigned");
    assert.strictEqual(read(serializeTransaction(legacy)), "unsigned");
    // the fields of an EIP-1559 one, then its parity, its r and its s
    const ending = (end: string) => read(`0x02cc0105808080808080c0${end}` as Hex.Hex);
    assert.strictEqual(ending("800180"), "unsigned");
    assert.strictEqual(ending("808001"), "unsigned");
    assert.deepStrictEqual(ending("800101"), { nonce: 5, chainId: 1 });
    // one item is neither
    assert.strictEqual(read("0x02ca0105808080808080c080"), undefined);
  });

  it.effect("reads nothing from bytes that are no transaction", () =>
    Effect.gen(function* () {
      const raw = yield* sign({ type: "eip1559", chainId: 1, nonce: 5, maxFeePerGas: 1n });
      const bytes = hexToBytes(raw);
      assert.deepStrictEqual(Signed.read(bytes), { nonce: 5, chainId: 1 });
      // cut anywhere, it ends before its list does
      for (let length = 0; length < bytes.length; length++) {
        assert.strictEqual(Signed.read(bytes.subarray(0, length)), undefined, `${length} bytes`);
      }
      for (const garbage of ["0x", "0x02", "0xc0", "0x02c0", "0x02c101", "0xdeadbeef", "0xf8"]) {
        assert.strictEqual(read(garbage as Hex.Hex), undefined, garbage);
      }
      // a list whose item says it is longer than the list
      assert.strictEqual(read("0x02c3018201"), undefined);
      // a string where the list of fields should be, and a list where a field should be
      assert.strictEqual(read("0x02820105"), undefined);
      assert.strictEqual(read("0x02c3c10105"), undefined);
    }),
  );
});
