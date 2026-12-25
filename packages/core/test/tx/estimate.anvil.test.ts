import { assert } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { type Address, Call, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestSigner } from "../../src/testing.ts";
import { Failed, InsufficientBalance, Probe, Token, Vault } from "../contract/definitions.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import { accounts } from "../crypto/keys.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { sendNow, setup } from "./kit.ts";
import { holding } from "./simulate/kit.ts";

const [first, second] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
const Alice = Signer.privateKey(Redacted.make(first.hex));
const alice = first.address;
const bob = second.address;

/** An account that has never held anything. */
const poor = `0x${"9d".repeat(20)}` as Address.Address;
const GWEI = 10n ** 9n;

/** What a block says a unit of gas costs, before the tip. */
const baseFee = Effect.map(Eth.getBlockByNumber("latest", false), (block) => block!.baseFeePerGas!);

anvil("Tx.estimate: what calls cost", (it) => {
  it.effect("is the gas at the fees a key would send with, and asks what a key asks", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const base = yield* baseFee;
      const { fee, maxFee, fields } = yield* requests.provide(
        Tx.estimate({ to: bob, value: 1n }, { from: alice }),
      );
      const [{ gas, maxFeePerGas, maxPriorityFeePerGas }] = fields as [Required<Tx.Fields>];
      assert.strictEqual(gas, 21_000n);
      assert.strictEqual(maxFeePerGas, 2n * base + maxPriorityFeePerGas!);
      assert.strictEqual(fee, 21_000n * (base + maxPriorityFeePerGas!));
      assert.strictEqual(maxFee, 21_000n * maxFeePerGas!);
      assert.strictEqual(requests.count("eth_estimateGas"), 1);
      assert.strictEqual(requests.count("eth_getBlockByNumber"), 1);
      assert.strictEqual(requests.count("eth_maxPriorityFeePerGas"), 1);
    }),
  );

  it.effect("one call, for an account that cannot pay: the same cost", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      // it holds the token, and not a wei
      yield* sendNow(alice, { to: token, data: Token.mint(poor, 50n) });
      yield* Anvil.setBalance(poor, 0n);
      const call = { to: token, data: Token.transfer(bob, 10n) };
      const requests = Counting.make();
      // the node refuses the account for the value it does not hold, whatever the call
      const ether = yield* requests.provide(
        Tx.estimate({ to: bob, value: 10n ** 18n }, { from: poor }),
      );
      assert.strictEqual(ether.fields[0].gas, 21_000n);
      assert.isTrue(ether.fee > 0n && ether.fee <= ether.maxFee);
      assert.strictEqual(requests.count("eth_estimateGas"), 2);

      const cost = yield* Tx.estimate(call, { from: poor });
      yield* Anvil.setBalance(poor, 10n ** 18n);
      assert.strictEqual(
        (yield* Tx.estimate(call, { from: poor })).fields[0].gas,
        cost.fields[0].gas,
      );
    }),
  );

  it.effect("several calls, for an account that cannot pay: the second needs the first", () =>
    Effect.gen(function* () {
      const { token, vault } = yield* setup;
      yield* sendNow(alice, { to: token, data: Token.mint(poor, 50n) });
      yield* Anvil.setBalance(poor, 0n);
      const calls = [
        { to: token, data: Token.approve(vault, 40n) },
        { to: vault, data: Vault.deposit(40n, poor) },
        { to: bob, value: 10n ** 18n },
      ] as const;
      const requests = Counting.make();
      const cost = yield* requests.provide(Tx.estimate(calls, { from: poor }));
      assert.strictEqual(cost.fields.length, 3);
      assert.strictEqual(cost.fields[2]?.gas, 31_500n);
      assert.isTrue(cost.fee > 0n && cost.fee < cost.maxFee);
      assert.strictEqual(requests.count("eth_simulateV1"), 2);

      // what an account that can pay is told
      yield* Anvil.setBalance(poor, 10n ** 19n);
      const rich = yield* Tx.estimate(calls, { from: poor });
      assert.deepStrictEqual(
        rich.fields.map(({ gas }) => gas),
        cost.fields.map(({ gas }) => gas),
      );
    }),
  );

  it.effect("a revert is the call's own, for an account that cannot pay as for another", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* Anvil.setBalance(poor, 0n);
      const transfer = { to: token, data: Token.transfer(bob, 10n) };
      const paid = { to: bob, value: 1n };
      for (const calls of [[transfer], [paid, transfer]]) {
        const error = yield* Effect.flip(Tx.estimate(calls, { from: poor }));
        assert(error._tag === "TxReverted");
        assert.strictEqual(error.call, calls.length - 1);
        assert.instanceOf(error.reason, InsufficientBalance);
        assert.deepStrictEqual(error.receipts, []);
      }
    }),
  );

  it.effect("what is set is kept: a limit is not measured, a cap bounds the cost", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const set = { gas: 50_000n, maxFeePerGas: 7n * GWEI, maxPriorityFeePerGas: GWEI, nonce: 3 };
      const cost = yield* requests.provide(
        Tx.estimate({ to: bob, value: 1n }, { from: alice }).pipe(Tx.fields(set)),
      );
      assert.deepStrictEqual(cost.fields, [set]);
      assert.strictEqual(cost.maxFee, 50_000n * 7n * GWEI);
      assert.strictEqual(requests.count("eth_estimateGas"), 0);

      // a cap below the base fee: what it would pay is the cap, never more
      const low = yield* Tx.estimate(
        { to: bob, value: 1n },
        { from: alice, fields: { maxFeePerGas: 5n } },
      );
      assert.deepStrictEqual([low.fee, low.maxFee], [105_000n, 105_000n]);

      const legacy = yield* Tx.estimate(
        { to: bob, value: 1n },
        { from: alice, fields: [{ gasPrice: 9n * GWEI }] },
      );
      assert.deepStrictEqual(legacy.fields, [{ gasPrice: 9n * GWEI, gas: 21_000n }]);
      assert.deepStrictEqual([legacy.fee, legacy.maxFee], [189_000n * GWEI, 189_000n * GWEI]);
    }),
  );

  it.effect("no call costs nothing", () =>
    Effect.gen(function* () {
      const signer = holding(alice);
      const cost = yield* signer.provide(Tx.estimate([]));
      assert.deepStrictEqual(cost, { fee: 0n, maxFee: 0n, fields: [] });
      assert.strictEqual(signer.asked(), 0);
    }),
  );
});

anvil("Tx.estimate: the fields of a send", (it) => {
  it.effect("all of a balance goes out with them, even when the base fee rises", () =>
    Effect.gen(function* () {
      const { maxFee, fields } = yield* Tx.estimate({ to: poor, value: 1n }, { from: alice });
      const value = (yield* Call.balance(alice)) - maxFee;
      yield* Anvil.setNextBlockBaseFeePerGas(fields[0].maxFeePerGas! - GWEI);
      yield* Tx.send({ to: poor, value }, { fields });
      assert.strictEqual(yield* Call.balance(poor), value);

      // one wei more is one too many, and the node is not what says it to the program
      yield* Anvil.setBalance(alice, value + maxFee);
      const error = yield* Effect.flip(Tx.send({ to: poor, value: value + 1n }, { fields }));
      assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "InsufficientFunds");
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a send pays no more than `maxFee`, and nothing is measured again", () =>
    Effect.gen(function* () {
      const calls = [
        { to: bob, value: 1n },
        { to: poor, value: 2n },
      ] as const;
      const { maxFee, fields } = yield* Tx.estimate(calls, { from: alice });
      const requests = Counting.make();
      const receipts = yield* requests.provide(Tx.send(calls, { fields }));
      const paid = receipts.reduce(
        (total, { gasUsed, effectiveGasPrice }) => total + gasUsed * effectiveGasPrice!,
        0n,
      );
      assert.isTrue(paid > 0n && paid <= maxFee);
      assert.strictEqual(requests.count("eth_simulateV1"), 0);
      assert.strictEqual(requests.count("eth_maxPriorityFeePerGas"), 0);
    }).pipe(Effect.provide(Alice)),
  );
});

anvil("a send the node refuses", (it) => {
  it.effect("is a Signer.Error for a key, whatever the refusal", () =>
    Effect.gen(function* () {
      const reasonOf = (value: bigint, fields: Tx.Fields = {}) =>
        Effect.map(Effect.flip(Tx.send({ to: bob, value }, { fields })), (error) => {
          assert(error._tag === "SignerError", error._tag);
          assert.strictEqual(error.cause?._tag, "RpcError");
          return error.reason._tag;
        });
      const more = 10n ** 30n;
      // refused while its gas is measured, and refused once it is signed
      assert.strictEqual(yield* reasonOf(more), "InsufficientFunds");
      assert.strictEqual(yield* reasonOf(more, { gas: 21_000n }), "InsufficientFunds");
      assert.strictEqual(yield* reasonOf(1n, { gas: 20_000n }), "GasTooLow");
      assert.strictEqual(yield* reasonOf(1n, { maxFeePerGas: 1n, gas: 21_000n }), "FeeTooLow");

      // another one at the nonce of a transaction that waits, for the same fees
      yield* Anvil.setAutomine(false);
      const fees = { maxFeePerGas: 20n * GWEI, maxPriorityFeePerGas: GWEI };
      const nonce = yield* Eth.getTransactionCount(alice, "latest");
      yield* Tx.submit({ to: bob, value: 1n }, { fields: { ...fees, nonce } });
      assert.strictEqual(yield* reasonOf(2n, { ...fees, nonce }), "ReplacementUnderpriced");
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("is the same Signer.Error for the wallet of the tests", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Tx.send({ to: bob, value: 10n ** 30n }));
      assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "InsufficientFunds");
    }).pipe(Effect.provide(TestSigner.layer())),
  );

  it.effect("is on the state that Call.stateOverride says", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const call = { to: token, data: Token.transfer(bob, 10n) } as const;
      // it holds nothing: the transfer reverts, and works once the token is one that takes all
      const failure = yield* Effect.flip(Tx.estimate(call, { from: poor }));
      assert.isTrue(failure._tag === "TxReverted" && failure.reason instanceof InsufficientBalance);
      const { fields } = yield* Tx.estimate(call, { from: poor }).pipe(
        // it returns true, whatever it is sent
        Call.stateOverride({ [token]: { code: "0x600160005260206000f3" } }),
      );
      assert.isTrue(fields[0]!.gas! > 21_000n && fields[0]!.gas! < 40_000n);
      // an account that cannot pay is measured on that state too, with a balance beside it
      const place = `0x${"cc".repeat(20)}` as Address.Address;
      const error = yield* Tx.estimate(
        [
          { to: bob, value: 10n ** 18n },
          { to: place, data: Probe.fail() },
        ],
        { from: poor },
      ).pipe(Call.stateOverride({ [place]: { code: ProbeCode.runtime } }), Effect.flip);
      assert.isTrue(error._tag === "TxReverted" && error.reason instanceof Failed);
      const [listed] = [yield* Effect.flip(Tx.estimate(call, { from: poor, fields: [{}, {}] }))];
      assert.strictEqual(listed._tag === "TxUnsupported" && listed.reason._tag, "Signing");
    }),
  );
});
