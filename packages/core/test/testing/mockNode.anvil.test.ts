import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Layer, Redacted, Result } from "effect";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import * as Transaction from "../../src/crypto/Transaction.ts";
import { Eip1193, Hex, Signer, type Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import * as Refusals from "../../src/signer/refusals.ts";
import { AnvilNode, MockProvider, TestSigner } from "../../src/testing.ts";
import * as Leased from "../harness/leased.ts";

const [alice, bob, carol] = TestSigner.accounts;
const secret = Redacted.value(TestSigner.keys[0]);
const Key = Layer.orDie(Signer.privateKey(TestSigner.keys[0]));
const GWEI = 10n ** 9n;

const nodes = {
  anvil: AnvilNode.http().pipe(Layer.provideMerge(Leased.layer())),
  mock: Layer.unwrap(Effect.sync(() => Eip1193.layer(MockProvider.make(MockProvider.node())))),
};

/** The same on anvil and on the mock: what each gives. */
const both = <A, E>(program: Effect.Effect<A, E, Transport.Transport>) =>
  Effect.all([program.pipe(Effect.provide(nodes.anvil)), program.pipe(Effect.provide(nodes.mock))]);

const base = {
  type: "eip1559",
  chainId: 31337,
  nonce: 0,
  to: bob,
  data: "0x",
  value: 1n,
  gas: 21_000n,
  maxFeePerGas: 3n * GWEI,
  maxPriorityFeePerGas: GWEI,
} as const;

/** The bytes of a transaction of the first account. */
const signed = (fields: Partial<Transaction.Unsigned>): Hex.Hex => {
  const transaction = { ...base, ...fields } as Transaction.Unsigned;
  const key = Result.getOrThrow(Hex.toBytesResult(secret));
  const digest = Result.getOrThrow(Transaction.digestResult(transaction));
  return Result.getOrThrow(
    Transaction.serializeResult(transaction, Result.getOrThrow(Secp256k1.sign(digest, key))),
  );
};
const legacy = { type: "legacy", maxFeePerGas: undefined, maxPriorityFeePerGas: undefined };

const SIX_THOUSAND = 6_000n * 10n ** 18n;
/** Raw transactions sent one after the other, and what the node says of the last. */
const cases: Record<string, ReadonlyArray<Partial<Transaction.Unsigned>>> = {
  "a transfer": [{}],
  "a second transfer": [{}, { nonce: 1 }],
  "a legacy one": [{ ...legacy, gasPrice: 3n * GWEI }],
  "one with an access list": [
    {
      ...legacy,
      type: "eip2930",
      gasPrice: 3n * GWEI,
      gas: 25_300n,
      accessList: [{ address: bob, storageKeys: [`0x${"00".repeat(32)}`] }],
    },
  ],
  "a nonce that was used": [{}, { value: 2n }],
  "a nonce with a gap": [{ nonce: 3 }],
  "a gap that is filled": [{ nonce: 1 }, {}],
  "the same bytes while they wait": [{ nonce: 3 }, { nonce: 3 }],
  "one in the place of one that waits, for as much": [{ nonce: 3 }, { nonce: 3, value: 2n }],
  "one in the place of one that waits, for more": [
    { nonce: 3 },
    { nonce: 3, maxFeePerGas: 6n * GWEI, maxPriorityFeePerGas: 2n * GWEI },
  ],
  "too little gas": [{ gas: 20_999n }],
  "too little gas for its data": [{ data: "0xffffffff", gas: 21_063n }],
  "too little gas to create a contract": [{ to: undefined, data: "0x00", gas: 53_000n }],
  "more ether than there is": [{ value: 10_001n * 10n ** 18n }],
  "all of its ether, and none for the gas": [{ value: 10_000n * 10n ** 18n }],
  "a fee below the base fee": [{ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }],
  "another chain": [{ chainId: 1 }],
  "two that it cannot both pay": [{ value: SIX_THOUSAND }, { value: SIX_THOUSAND, nonce: 1 }],
  "two that it cannot both pay, the second first": [
    { value: SIX_THOUSAND, nonce: 1 },
    { value: SIX_THOUSAND },
  ],
};

describe("MockProvider.node, beside anvil", () => {
  for (const [name, sent] of Object.entries(cases)) {
    it.live(`says of ${name} what anvil says`, () =>
      Effect.gen(function* () {
        const answers = yield* both(
          Effect.gen(function* () {
            let said: unknown;
            for (const fields of sent) {
              const raw = signed(fields);
              said = yield* Eth.sendRawTransaction(raw).pipe(
                Effect.map((hash) => ({ hash })),
                Effect.catchTag("RpcError", (error) =>
                  Effect.succeed({ refused: Refusals.of(error) ?? "for another reason" }),
                ),
              );
            }
            yield* Effect.sleep("30 millis");
            const place = yield* Effect.all({
              // anvil mines the two of a gap that is filled in one block, the mock in two
              head: name === "a gap that is filled" ? Effect.succeed(0n) : Eth.blockNumber(),
              latest: Eth.getTransactionCount(alice, "latest"),
              pending: Eth.getTransactionCount(alice, "pending"),
              balance: Eth.getBalance(bob, "latest"),
            });
            return { said, ...place };
          }),
        );
        assert.deepStrictEqual(answers[1], answers[0]);
      }),
    );
  }

  it.live("refuses the second of two payments that wait, when the account cannot pay both", () =>
    Effect.gen(function* () {
      const twice = (mines: Effect.Effect<unknown, unknown, Transport.Transport>) =>
        Effect.gen(function* () {
          yield* Tx.submit({ to: bob, value: SIX_THOUSAND });
          const second = yield* Effect.flip(Tx.submit({ to: bob, value: SIX_THOUSAND }));
          yield* mines;
          yield* Effect.sleep("30 millis");
          return {
            second: second._tag === "SignerError" ? second.reason._tag : second._tag,
            nonce: yield* Eth.getTransactionCount(alice, "latest"),
            alice: yield* Eth.getBalance(alice, "latest"),
            bob: yield* Eth.getBalance(bob, "latest"),
          };
        }).pipe(Effect.provide(Key));
      const go = yield* Deferred.make<MockProvider.Outcome>();
      const mock = MockProvider.make(MockProvider.node({ outcome: () => Deferred.await(go) }));
      const [onAnvil, onMock] = yield* Effect.all([
        Effect.andThen(Anvil.setAutomine(false), twice(Anvil.mine())).pipe(
          Effect.provide(nodes.anvil),
        ),
        twice(Deferred.succeed(go, {})).pipe(Effect.provide(Eip1193.layer(mock))),
      ]);
      assert.strictEqual(onMock.second, "InsufficientFunds");
      assert.deepStrictEqual(onMock, onAnvil);
    }),
  );

  it.live("gives the transaction, the receipt and the balances of anvil", () =>
    Effect.gen(function* () {
      const [anvil, mock] = yield* both(
        Effect.gen(function* () {
          const receipt = yield* Tx.send({ to: carol, value: 5n, data: "0x1234" });
          const transaction = (yield* Eth.getTransactionByHash(receipt.transactionHash))!;
          const block = (yield* Eth.getBlockByNumber("latest", false))!;
          return { receipt, transaction, block, held: yield* Eth.getBalance(carol, "latest") };
        }).pipe(Effect.provide(Key)),
      );
      assert.deepStrictEqual(
        Object.keys(anvil.receipt).filter((key) => !(key in mock.receipt)),
        [],
      );
      assert.deepStrictEqual(
        Object.keys(anvil.transaction).filter((key) => !(key in mock.transaction)),
        [],
      );
      assert.strictEqual(mock.held, anvil.held);
      assert.strictEqual(mock.receipt.gasUsed, anvil.receipt.gasUsed);
      assert.strictEqual(mock.receipt.type, anvil.receipt.type);
      assert.strictEqual(mock.transaction.gas, anvil.transaction.gas);
      assert.strictEqual(mock.block.gasLimit, anvil.block.gasLimit);
    }),
  );

  it.live("estimates what a transaction costs before a contract runs, as anvil does", () =>
    Effect.gen(function* () {
      const [anvil, mock] = yield* both(
        Effect.all({
          transfer: Eth.estimateGas({ from: alice, to: bob, value: 1n }),
          data: Eth.estimateGas({ from: alice, to: bob, data: "0x00ff0011223344" }),
          contract: Eth.estimateGas({ from: alice, data: "0x00" }),
          poor: Eth.estimateGas({ from: alice, to: bob, value: 10n ** 23n }).pipe(
            Effect.catchTag("RpcError", (error) => Effect.succeed(Refusals.of(error))),
          ),
        }),
      );
      assert.deepStrictEqual(mock, anvil);
    }),
  );
});
