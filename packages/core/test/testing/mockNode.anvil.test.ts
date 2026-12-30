import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Layer, Redacted, Result } from "effect";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import * as Transaction from "../../src/crypto/Transaction.ts";
import { Address, Eip1193, Hex, Signer, type Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import type * as TransactionRequest from "../../src/rpc/shapes/execution/TransactionRequest.ts";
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

/**
 * Until the node has mined what it can. Anvil says the hash of a transaction a moment before it
 * mines it, and the next one may come first: one time in 200 on a slow machine.
 */
const mined = Effect.all([
  Eth.getTransactionCount(alice, "latest"),
  Eth.getTransactionCount(alice, "pending"),
]).pipe(Effect.repeat({ until: ([latest, pending]) => latest === pending }));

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
const creation = (bytes: number) =>
  ({ to: undefined, value: 0n, gas: 5_000_000n, data: `0x${"00".repeat(bytes)}` }) as const;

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
  "more gas than a block has": [{ gas: 30_000_001n }],
  "the longest code that creates a contract": [creation(49_152)],
  "a byte more than that": [creation(49_153)],
};

/** Requests that say something wrong, or nearly: an estimate, and a send by the node. */
const requests: Record<string, Partial<TransactionRequest.TransactionRequest>> = {
  "less gas than it costs": { gas: 20_999n },
  "the gas it costs": { gas: 21_000n },
  "a fee below the base fee": { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n },
  "a price below the base fee": { gasPrice: 1n },
  "a tip above the most it pays": { maxFeePerGas: 2n * GWEI, maxPriorityFeePerGas: 3n * GWEI },
  "the id of another chain": { chainId: 1 },
  "both styles of fee": { gasPrice: 3n * GWEI, maxFeePerGas: 3n * GWEI },
  "a price and a tip": { gasPrice: 3n * GWEI, maxPriorityFeePerGas: 1n },
  "an input that is not its data": { input: "0x01", data: "0x02" },
  "its data twice": { input: "0x01", data: "0x01" },
  "code that is too long": { data: `0x${"00".repeat(49_153)}` },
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
              yield* mined;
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

  for (const [name, fields] of Object.entries(requests)) {
    it.live(`says of a request with ${name} what anvil says`, () =>
      Effect.gen(function* () {
        const isCreation = name === "code that is too long";
        const request = { from: alice, ...(!isCreation && { to: bob }), ...fields };
        const said = <A, E extends { readonly message: string }, R>(
          asked: Effect.Effect<A, E, R>,
        ) =>
          Effect.match(asked, {
            onSuccess: (value) => ({ value }),
            onFailure: (error) => ({
              code: (error as { code?: number }).code,
              says: error.message,
            }),
          });
        const [anvil, mock] = yield* both(
          Effect.all([
            said(Eth.estimateGas(request)),
            // its hash is one of the node
            said(Effect.as(Eth.sendTransaction(request), "sent")),
          ]),
        );
        assert.deepStrictEqual(mock[0], anvil[0]);
        // anvil fills in the gas before it looks at the rest of a send, and has other words for it
        assert.strictEqual("value" in mock[1], "value" in anvil[1]);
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

  it.live("writes the bloom of the events as anvil does", () =>
    Effect.gen(function* () {
      const topics = [`0x${"ab".repeat(32)}`, `0x${"cd".repeat(32)}`] as const;
      const address = yield* Address.fromCreate({ from: alice, nonce: 0 });
      // PUSH32 PUSH32 PUSH0 PUSH0 LOG2: a contract that emits an event as it is created
      const data = `0x7f${topics[1].slice(2)}7f${topics[0].slice(2)}5f5fa200` as const;
      const mock = MockProvider.make(
        MockProvider.node({
          outcome: () => Effect.succeed({ logs: [{ address, topics, data: "0x" }] }),
        }),
      );
      const created = Effect.gen(function* () {
        const hash = yield* Eth.sendTransaction({ from: alice, data, gas: 200_000n });
        yield* mined;
        const receipt = (yield* Eth.getTransactionReceipt(hash))!;
        const block = (yield* Eth.getBlockByNumber("latest", false))!;
        return [receipt.logsBloom, block.logsBloom, receipt.logs[0]!.topics];
      });
      const onMock = yield* created.pipe(Effect.provide(Eip1193.layer(mock)));
      assert.deepStrictEqual(onMock, yield* created.pipe(Effect.provide(nodes.anvil)));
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
