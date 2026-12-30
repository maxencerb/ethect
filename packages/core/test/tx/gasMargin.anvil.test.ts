import { assert } from "@effect/vitest";
import { Effect, Redacted, Result } from "effect";
import { encodeFunctionData } from "viem";
import { type Address, Call, Signer, Transport, Tx } from "../../src/index.ts";
import { mainnet } from "../../src/chains.ts";
import { register } from "../../src/internal/chain.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { accounts } from "../crypto/keys.ts";
import * as Settler from "../fixtures/contracts/Settler.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { quickly, sendNow } from "./kit.ts";
import { made } from "./simulate/kit.ts";

const [first, second] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
const Alice = Signer.privateKey(Redacted.make(first.hex));
const alice = first.address;
const bob = second.address;

const deposit = encodeFunctionData({ abi: Settler.abi, functionName: "deposit" });
const withdraw = encodeFunctionData({ abi: Settler.abi, functionName: "withdraw" });

/** No margin: the estimate as it is. */
const bare = Effect.provideService(Tx.GasMargin, 0);

const gasOf = (hash: Address.Address | `0x${string}`) =>
  Effect.map(Eth.getTransactionByHash(hash as never), (sent) => sent!.gas);

/** A vault that has settled a deposit before: settling the next ones costs the same each time. */
const savings = Effect.gen(function* () {
  const vault = yield* deploy(Settler);
  yield* sendNow(alice, { to: vault, data: deposit });
  yield* sendNow(alice, { to: vault, data: withdraw });
  return { vault, call: { to: vault, data: withdraw } };
});

/**
 * Submits a withdrawal, and has someone else's deposit mined just before it, in the same block:
 * it costs more than when it was measured. What became of it.
 */
const afterADeposit = <E, R>(vault: Address.Address, submit: Effect.Effect<Tx.Pending, E, R>) =>
  Effect.gen(function* () {
    // what is due from before is settled: the measure finds nothing to settle
    yield* sendNow(alice, { to: vault, data: withdraw });
    yield* Chain.automine(false);
    const pending = yield* submit;
    const tip = 10n ** 12n;
    yield* Eth.sendTransaction({
      from: bob,
      to: vault,
      data: deposit,
      maxFeePerGas: 10n * tip,
      maxPriorityFeePerGas: tip,
    });
    yield* Chain.mine();
    yield* Chain.automine(true);
    return yield* Effect.result(Tx.wait(pending));
  });

anvil("Tx.GasMargin", (it) => {
  it.effect("a call that costs more in its block goes through with it, and not without", () =>
    Effect.gen(function* () {
      const { vault, call } = yield* savings;
      const short = yield* afterADeposit(vault, bare(Tx.submit(call)));
      assert(Result.isFailure(short) && short.failure._tag === "TxReverted");
      assert.strictEqual(short.failure.outOfGas, true);
      assert.strictEqual(
        short.failure.message,
        "The call reverted: it ran out of gas. Send it with more: its `gas`, or `Tx.GasMargin`",
      );
      const [receipt] = short.failure.receipts;
      assert.strictEqual(yield* gasOf(receipt!.transactionHash), receipt!.gasUsed);

      const enough = yield* afterADeposit(vault, Tx.submit(call));
      assert(Result.isSuccess(enough));
      const [mined] = enough.success;
      // the estimate alone was short: a sixth of the limit is the margin
      const limit = yield* gasOf(mined!.transactionHash);
      assert.isTrue(mined!.gasUsed > (limit! * 5n) / 6n + 1n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the same number from Tx.estimate, Tx.send and Signer.signTransaction", () =>
    Effect.gen(function* () {
      const { call } = yield* savings;
      const { fee, maxFee, fields } = yield* Tx.estimate(call, { from: alice });
      const { gas, maxFeePerGas } = fields[0];
      const estimate = yield* Eth.estimateGas({ from: alice, ...call });
      assert.strictEqual(gas, (estimate * 6n) / 5n);
      // the most is for the limit, and the likely cost for what was measured
      assert.strictEqual(maxFee, gas! * maxFeePerGas!);
      assert.strictEqual(fee % estimate, 0n);
      const { raw } = yield* Signer.signTransaction(call);
      const hash = yield* Eth.sendRawTransaction(raw);
      assert.strictEqual(yield* gasOf(hash), gas);
      yield* Chain.mined(hash);

      const none = yield* bare(Tx.estimate(call, { from: alice }));
      assert.strictEqual(none.fields[0].gas, yield* Eth.estimateGas({ from: alice, ...call }));
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a plain transfer keeps 21,000, and a gas that is set is not touched", () =>
    Effect.gen(function* () {
      const { call } = yield* savings;
      const plain = yield* Tx.send({ to: bob, value: 1n });
      assert.strictEqual(yield* gasOf(plain.transactionHash), 21_000n);
      const set = yield* Tx.send(call, { fields: { gas: 300_001n } });
      assert.strictEqual(yield* gasOf(set.transactionHash), 300_001n);
      const { raw } = yield* Signer.signTransaction(call, { fields: { gas: 300_002n } });
      assert.strictEqual(yield* gasOf(yield* Eth.sendRawTransaction(raw)), 300_002n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("several calls: half as much again as each used, and not a fifth on top", () =>
    Effect.gen(function* () {
      const { call } = yield* savings;
      const calls = [call, { to: bob, value: 1n }, call];
      const simulated = yield* Tx.simulate(calls, { from: alice, method: "simulateV1" });
      const [block] = yield* Eth.simulateV1({
        blockStateCalls: [{ calls: calls.map((one) => ({ from: alice, ...one })) }],
      });
      const used = block!.calls.map(({ gasUsed }) => gasUsed);
      const limits = used.map((gas) => (gas * 3n) / 2n);
      assert.deepStrictEqual(simulated.gas, limits);
      const { fields } = yield* Tx.estimate(calls, { from: alice });
      assert.deepStrictEqual(
        fields.map(({ gas }) => gas),
        limits,
      );
      const receipts = yield* Tx.send(calls);
      assert.deepStrictEqual(
        yield* Effect.forEach(receipts, ({ transactionHash }) => gasOf(transactionHash)),
        limits,
      );

      // another margin, where each is asked for
      const half = Effect.provideService(Tx.GasMargin, 0.5);
      const more = used.map((gas) => (gas * 15n) / 8n);
      const again = yield* half(Tx.simulate(calls, { from: alice, method: "simulateV1" }));
      assert.deepStrictEqual(again.gas, more);
      const estimated = yield* half(Tx.estimate(calls, { from: alice }));
      assert.deepStrictEqual(
        estimated.fields.map(({ gas }) => gas),
        more,
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect(
    "several calls on Monad, which measures none together: one by one, each estimated",
    () =>
      Effect.gen(function* () {
        const { call } = yield* savings;
        yield* Anvil.setChainId(143);
        register(yield* Transport.Transport, { ...mainnet, id: 143, name: "Monad" });
        const requests = Counting.make();
        const refused = yield* requests.provide(
          Effect.flip(Tx.send([call, call], { batch: "atomic" })),
        );
        assert.strictEqual(refused._tag, "TxUnsupported");
        const receipts = yield* Tx.send([call, call]);
        assert.deepStrictEqual(
          receipts.map(({ status }) => status),
          ["success", "success"],
        );
        assert.strictEqual(requests.count("eth_simulateV1"), 0);
        // nothing is sent for the calls together
        const together = yield* Effect.flip(
          Effect.flatMap(Tx.plan([call, call]), ([step]) => Tx.submit(step!)),
        );
        assert.strictEqual(together._tag === "TxUnsupported" && together.reason._tag, "Gas");
      }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("behind a proxy, which keeps some gas, it is told all the same", () =>
    Effect.gen(function* () {
      const { vault } = yield* savings;
      const proxy = made(41);
      // ERC-1167: every call goes to the vault, on the state of the proxy
      yield* Anvil.setCode(
        proxy,
        `0x363d3d373d3d3d363d73${vault.slice(2)}5af43d82803e903d91602b57fd5bf3`,
      );
      for (const data of [deposit, withdraw]) yield* sendNow(alice, { to: proxy, data });
      const call = { to: proxy, data: withdraw };
      // a limit that was too low for the block before as well
      const gas = (yield* Eth.estimateGas({ from: alice, ...call })) - 2_000n;
      const failed = yield* Effect.flip(Tx.send(call, { fields: { gas } }));
      assert(failed._tag === "TxReverted");
      assert.strictEqual(failed.outOfGas, true);
      const [receipt] = failed.receipts;
      assert.isTrue(receipt!.gasUsed < gas);

      // it needed more for what came before it in its block alone: run again on the block before,
      // it passes, and its receipt does not say that it used all its gas
      const short = yield* afterADeposit(proxy, bare(Tx.submit(call)));
      assert(Result.isFailure(short) && short.failure._tag === "TxReverted");
      assert.isFalse("outOfGas" in short.failure);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a revert that used its whole limit, the floor of its data, is no lack of gas", () =>
    Effect.gen(function* () {
      const refuses = made(42);
      yield* Anvil.setCode(refuses, "0x5f5ffd");
      const data = `0x${"01".repeat(4_000)}` as const;
      const gas = 181_000n;
      const failed = yield* Effect.flip(Tx.send({ to: refuses, data }, { fields: { gas } }));
      assert(failed._tag === "TxReverted");
      assert.strictEqual(failed.receipts[0]?.gasUsed, gas);
      assert.isFalse("outOfGas" in failed);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("never above the limit of a block", () =>
    Effect.gen(function* () {
      const { call } = yield* savings;
      const estimate = yield* Eth.estimateGas({ from: alice, ...call });
      // room for the call and a transfer, and none for the margin
      const block = estimate + 22_000n;
      yield* Anvil.setBlockGasLimit(block);
      yield* Chain.mine();
      const { fields } = yield* Tx.estimate(call, { from: alice });
      assert.strictEqual(fields[0].gas, block);
      const calls = [call, { to: bob, value: 1n }];
      const several = yield* Tx.estimate(calls, { from: alice });
      const simulated = yield* Tx.simulate(calls, { from: alice, method: "simulateV1" });
      assert.deepStrictEqual(
        several.fields.map(({ gas }) => gas),
        [block, 31_500n],
      );
      assert.deepStrictEqual(simulated.gas, [block, 31_500n]);
      const { raw } = yield* Signer.signTransaction(call);
      assert.strictEqual(yield* gasOf(yield* Eth.sendRawTransaction(raw)), block);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("reads the block once, for the fees and for its limit", () =>
    Effect.gen(function* () {
      const { call } = yield* savings;
      const requests = Counting.make();
      yield* requests.provide(Signer.signTransaction(call));
      assert.strictEqual(requests.count("eth_getBlockByNumber"), 1);
      // the fees are set: the block is read for its limit, except for a plain transfer
      const fields = { maxFeePerGas: 10n ** 11n, maxPriorityFeePerGas: 1n };
      const set = Counting.make();
      yield* set.provide(Signer.signTransaction(call, { fields }));
      assert.strictEqual(set.count("eth_getBlockByNumber"), 1);
      yield* set.provide(Signer.signTransaction({ to: bob, value: 1n }, { fields }));
      assert.strictEqual(set.count("eth_getBlockByNumber"), 1);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("everything an account has goes to a contract, with nothing short", () =>
    Effect.gen(function* () {
      const vault = yield* deploy(Settler);
      const me = yield* Signer.address;
      const { maxFee, fields } = yield* Tx.estimate({ to: vault, value: 1n }, { from: me });
      assert.isTrue(fields[0]!.gas! > 21_000n);
      const value = (yield* Call.balance(me)) - maxFee;
      yield* Tx.send({ to: vault, value }, { fields });
      assert.strictEqual(yield* Eth.getBalance(vault, "latest"), value);
      // one wei more and the account does not hold the limit at its fee cap
      yield* Anvil.setBalance(me, 10n ** 18n);
      const again = yield* Tx.estimate({ to: vault, value: 1n }, { from: me });
      const over = 10n ** 18n - again.maxFee + 1n;
      const refused = yield* Effect.flip(
        Tx.send({ to: vault, value: over }, { fields: again.fields }),
      );
      assert(refused._tag === "SignerError");
      assert.strictEqual(refused.reason._tag, "InsufficientFunds");
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("Tx.GasMargin in the tests of a program", (it) => {
  it.effect("TestSigner adds it, for one call and for several as one", () =>
    Effect.gen(function* () {
      const { vault, call } = yield* savings;
      for (const calls of [[call], [call, call]]) {
        const submit = Tx.submit(calls);
        assert.isTrue(Result.isSuccess(yield* afterADeposit(vault, submit)));
        const short = yield* afterADeposit(vault, bare(submit));
        assert(Result.isFailure(short) && short.failure._tag === "TxReverted");
      }
    }).pipe(Effect.provide(TestSigner.layer({ atomic: "supported" })), quickly),
  );

  it.effect("TestWallet adds it, for one call and for several as one", () =>
    Effect.gen(function* () {
      const { vault, call } = yield* savings;
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      // a wallet has the margin of where it is made: that of a program is not its own
      const none = yield* bare(TestWallet.make({ accounts: [alice], permitted: true }));
      for (const calls of [[call], [call, call]]) {
        const submit = Tx.submit(calls);
        const by = ({ provider }: TestWallet.TestWallet) =>
          afterADeposit(vault, submit).pipe(Effect.provide(Signer.wallet(provider)));
        assert.isTrue(Result.isSuccess(yield* by(wallet)));
        const short = yield* by(none);
        assert(Result.isFailure(short) && short.failure._tag === "TxReverted");
      }
      const set = yield* Tx.send(call, { fields: { gas: 300_001n } }).pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
      );
      assert.strictEqual(yield* gasOf(set.transactionHash), 300_001n);
    }).pipe(quickly),
  );

  it.effect("TestWallet sends a call that would revert with all the gas there is", () =>
    Effect.gen(function* () {
      const refuses = made(42);
      yield* Anvil.setCode(refuses, "0x5f5ffd");
      const { provider } = yield* TestWallet.make({ accounts: [alice], permitted: true });
      // ether to a contract that refuses it: 21,000 would run out of gas, and say so
      const failed = yield* Effect.flip(Tx.send({ to: refuses, value: 1n })).pipe(
        Effect.provide(Signer.wallet(provider)),
      );
      assert(failed._tag === "TxReverted", String(failed));
      assert.isFalse("outOfGas" in failed);
      const [receipt] = failed.receipts;
      assert.strictEqual(yield* gasOf(receipt!.transactionHash), 2n ** 24n);
    }).pipe(quickly),
  );
});
