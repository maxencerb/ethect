import { assert } from "@effect/vitest";
import { Effect, Fiber, Schedule } from "effect";
import { type Address, Call, Err, RpcError, Signer, Tx } from "../../src/index.ts";
import { Eth, Txpool } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { ExceededMaxDeposit } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import * as Refusing from "../harness/refusing.ts";
import { Alice } from "../signer/local/kit.ts";
import { aLook, CAP, quickly, sendNow, setup } from "./kit.ts";

/** A user who says no to the requests given, and yes to the rest. Every prompt is kept. */
const user = (...refused: ReadonlyArray<string>) => {
  const prompts: Array<string> = [];
  return {
    prompts,
    approve: ({ method }: { readonly method: string }) => {
      prompts.push(method);
      return !refused.includes(method);
    },
  };
};

/** A wallet of the node's first account, and the signer over it. */
const wallet = (options: Omit<TestWallet.Options, "accounts">) =>
  Effect.gen(function* () {
    const [alice] = yield* Eth.accounts();
    const made = yield* TestWallet.make({ accounts: [alice!], ...options });
    return { made, sign: Effect.provide(Signer.wallet(made.provider)) };
  });

/** An approval and a deposit of as much: the second call needs the first. */
const depositing = (assets = 40n) =>
  Effect.map(setup, (kit) => ({
    ...kit,
    calls: [kit.token.approve(kit.vaultAt, assets), kit.vault.deposit(assets, kit.alice)] as const,
  }));

/** Mines a block every 30 ms beside the test, on a node that mines none by itself. */
const mining = Effect.gen(function* () {
  yield* Chain.automine(false);
  yield* Effect.forkScoped(Effect.repeat(Chain.mine(), Schedule.spaced("30 millis")));
});

anvil("Tx.send: one call", (it) => {
  it.effect("gives its receipt, once it is in a block", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const receipt = yield* Tx.send(token.transfer(bob, 10n));
      assert.isFalse(Array.isArray(receipt));
      assert.deepStrictEqual([receipt.status, receipt.from], ["success", alice]);
      assert.strictEqual(yield* token.balanceOf(bob), 10n);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("a list of one call gives a list of one receipt, and no call gives none", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      const receipts = yield* Tx.send([token.transfer(bob, 10n)]);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success"],
      );
      assert.deepStrictEqual(yield* Tx.send([]), []);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("ether: a plain transfer, as another account, as deep as asked", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* setup;
      const before = yield* Eth.getBalance(alice, "latest");
      const sent = yield* Eth.getTransactionCount(bob, "latest");
      const sending = yield* Effect.forkChild(
        Tx.send(Call.make({ to: alice, value: 7n }), { from: bob, confirmations: 2 }),
      );
      // The transfer is in its block before the look: on a slow machine it would otherwise
      // reach the node after the block mined below, and wait for one that never comes.
      yield* Effect.repeat(Eth.getTransactionCount(bob, "latest"), {
        until: (count) => count > sent,
        schedule: Schedule.spaced("5 millis"),
      });
      yield* aLook;
      assert.isUndefined(sending.pollUnsafe());
      yield* Chain.mine();
      const receipt = yield* Fiber.join(sending);
      assert.strictEqual(receipt.from, bob);
      assert.strictEqual(yield* Eth.getBalance(alice, "latest"), before + 7n);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("a refusal is SignerRejected, and nothing is sent", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const { prompts, approve } = user("eth_sendTransaction");
      const { sign } = yield* wallet({ approve });
      const before = yield* Eth.getTransactionCount(alice, "pending");
      const error = yield* Tx.send(token.transfer(bob, 10n)).pipe(Effect.flip, sign);
      assert.instanceOf(error, Signer.Rejected);
      assert.deepStrictEqual(prompts, ["eth_sendTransaction"]);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
    }).pipe(quickly),
  );

  it.effect("fails with the typed error of the call, caught by its tag", () =>
    Effect.gen(function* () {
      const { alice, token, vault, vaultAt } = yield* setup;
      yield* sendNow(alice, token.approve(vaultAt, 1000n));
      const max = yield* Tx.send(vault.deposit(CAP + 1n, alice)).pipe(
        Effect.as(undefined),
        Effect.catchTag("TxReverted", (error) =>
          Effect.succeed(
            error.reason._tag === "ERC4626ExceededMaxDeposit" ? error.reason.max : undefined,
          ),
        ),
      );
      assert.strictEqual(max, CAP);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("an optional capability the wallet lacks is left out: a plain transaction", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      const { prompts, approve } = user();
      const { made, sign } = yield* wallet({ approve });
      const receipt = yield* Tx.send(token.transfer(bob, 10n), {
        capabilities: { paymasterService: { url: "https://paymaster.example", optional: true } },
      }).pipe(sign);
      assert.strictEqual(receipt.status, "success");
      assert.deepStrictEqual(prompts, ["eth_sendTransaction"]);
      // the wallet was asked what it has, and not for a batch
      const asked = (yield* made.requests).map((request) => request.method);
      assert.include(asked, "wallet_getCapabilities");
      assert.notInclude(asked, "wallet_sendCalls");
    }).pipe(quickly),
  );

  it.effect(
    "a capability that is not optional is asked for, and a wallet that lacks it refuses",
    () =>
      Effect.gen(function* () {
        const { bob, token } = yield* setup;
        const { sign } = yield* wallet({});
        const error = yield* Tx.send(token.transfer(bob, 10n), {
          capabilities: { paymasterService: { url: "https://paymaster.example" } },
        }).pipe(Effect.flip, sign);
        assert.instanceOf(error, Tx.Unsupported);
        assert.strictEqual(error.reason, "capability");
      }).pipe(quickly),
  );
});

anvil("Tx.send: several calls, on a wallet", (it) => {
  it.effect("that batches: one prompt, and one receipt for them all", () =>
    Effect.gen(function* () {
      const { alice, vault, calls } = yield* depositing();
      const { prompts, approve } = user();
      const { sign } = yield* wallet({ atomic: "supported", approve });
      const receipts = yield* Tx.send(calls).pipe(sign);
      assert.deepStrictEqual(prompts, ["wallet_sendCalls"]);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success"],
      );
      assert.strictEqual(yield* vault.balanceOf(alice), 40n);
    }).pipe(quickly),
  );

  it.effect("that does not: one prompt each, each mined before the next is signed", () =>
    Effect.gen(function* () {
      const { alice, vault, calls } = yield* depositing();
      const { prompts, approve } = user();
      const { sign } = yield* wallet({ atomic: "unsupported", approve });
      // Sent together, both would be in the same block: no block is mined between two requests.
      yield* mining;
      const receipts = yield* Tx.send(calls).pipe(sign);
      assert.deepStrictEqual(prompts, ["eth_sendTransaction", "eth_sendTransaction"]);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success", "success"],
      );
      assert.isBelow(Number(receipts[0]!.blockNumber), Number(receipts[1]!.blockNumber));
      assert.strictEqual(yield* vault.balanceOf(alice), 40n);
    }).pipe(quickly),
  );

  it.effect("with no EIP-5792 at all: the same, and it is never asked for a batch", () =>
    Effect.gen(function* () {
      const { alice, vault, calls } = yield* depositing();
      const { prompts, approve } = user();
      const { made, sign } = yield* wallet({ atomic: "none", approve });
      const receipts = yield* Tx.send(calls).pipe(sign);
      assert.deepStrictEqual(prompts, ["eth_sendTransaction", "eth_sendTransaction"]);
      assert.strictEqual(receipts.length, 2);
      assert.strictEqual(yield* vault.balanceOf(alice), 40n);
      assert.notInclude(
        (yield* made.requests).map((request) => request.method),
        "wallet_sendCalls",
      );
    }).pipe(quickly),
  );

  it.effect("whose user declines the upgrade: the calls still go, one by one", () =>
    Effect.gen(function* () {
      const { alice, vault, calls } = yield* depositing();
      const { prompts, approve } = user("upgrade");
      const { sign } = yield* wallet({ atomic: "ready", approve });
      const receipts = yield* Tx.send(calls).pipe(sign);
      assert.deepStrictEqual(prompts, ["upgrade", "eth_sendTransaction", "eth_sendTransaction"]);
      assert.strictEqual(receipts.length, 2);
      assert.strictEqual(yield* vault.balanceOf(alice), 40n);
    }).pipe(quickly),
  );

  it.effect("whose user declines the upgrade, when all or nothing was asked: it fails", () =>
    Effect.gen(function* () {
      const { calls } = yield* depositing();
      const { prompts, approve } = user("upgrade");
      const { sign } = yield* wallet({ atomic: "ready", approve });
      const error = yield* Tx.send(calls, { batch: "atomic" }).pipe(Effect.flip, sign);
      assert.instanceOf(error, Tx.Unsupported);
      assert.strictEqual(error.reason, "upgradeRejected");
      assert.deepStrictEqual(prompts, ["upgrade"]);
    }).pipe(quickly),
  );

  it.effect('batch: "atomic" on one that does not batch fails before any prompt', () =>
    Effect.gen(function* () {
      const { calls } = yield* depositing();
      const { prompts, approve } = user();
      const { sign } = yield* wallet({ atomic: "unsupported", approve });
      const error = yield* Tx.send(calls, { batch: "atomic" }).pipe(Effect.flip, sign);
      assert.instanceOf(error, Tx.Unsupported);
      assert.strictEqual(error.reason, "atomic");
      assert.deepStrictEqual(prompts, []);
    }).pipe(quickly),
  );

  it.effect('batch: "never" on one that batches: one prompt per call', () =>
    Effect.gen(function* () {
      const { calls } = yield* depositing();
      const { prompts, approve } = user();
      const { sign } = yield* wallet({ atomic: "supported", approve });
      const receipts = yield* Tx.send(calls, { batch: "never" }).pipe(sign);
      assert.deepStrictEqual(prompts, ["eth_sendTransaction", "eth_sendTransaction"]);
      assert.strictEqual(receipts.length, 2);
    }).pipe(quickly),
  );

  it.effect("transaction fields have no place in a batch: the calls go one by one, with them", () =>
    Effect.gen(function* () {
      const { calls } = yield* depositing();
      const { prompts, approve } = user();
      const { sign } = yield* wallet({ atomic: "supported", approve });
      const receipts = yield* Tx.send(calls, { transaction: { gas: 300_000n } }).pipe(sign);
      assert.deepStrictEqual(prompts, ["eth_sendTransaction", "eth_sendTransaction"]);
      const sent = yield* Effect.forEach(receipts, (receipt) =>
        Eth.getTransactionByHash(receipt.transactionHash),
      );
      assert.deepStrictEqual(
        sent.map((transaction) => transaction?.gas),
        [300_000n, 300_000n],
      );
    }).pipe(quickly),
  );

  it.effect("a refusal of the second signature is SignerRejected: the first call stays sent", () =>
    Effect.gen(function* () {
      const { alice, token, vault, vaultAt, calls } = yield* depositing();
      let asked = 0;
      const { sign } = yield* wallet({ atomic: "unsupported", approve: () => ++asked < 2 });
      const error = yield* Tx.send(calls).pipe(Effect.flip, sign);
      assert.instanceOf(error, Signer.Rejected);
      assert.strictEqual(yield* token.allowance(alice, vaultAt), 40n);
      assert.strictEqual(yield* vault.balanceOf(alice), 0n);
    }).pipe(quickly),
  );
});

anvil("Tx.send: several calls, with a local key", (it) => {
  it.effect("are sent together, at nonces in a row: one receipt each", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { alice, vault, calls } = yield* depositing();
      const nonce = yield* Eth.getTransactionCount(alice, "latest");
      // No block is mined until both are in the pool: the second is not held back for the
      // first. A block every 30 ms beside the send would hold both only on a machine that
      // sends them within one.
      yield* Chain.automine(false);
      const sending = yield* Effect.forkChild(Tx.send(calls).pipe(requests.provide));
      yield* Effect.repeat(Txpool.status(), {
        until: ({ pending }) => pending >= 2,
        schedule: Schedule.spaced("5 millis"),
      });
      yield* mining;
      const receipts = yield* Fiber.join(sending);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success", "success"],
      );
      const sent = yield* Effect.forEach(receipts, (receipt) =>
        Eth.getTransactionByHash(receipt.transactionHash),
      );
      assert.deepStrictEqual(
        sent.map((transaction) => transaction?.nonce),
        [nonce, nonce + 1],
      );
      assert.strictEqual(receipts[0]!.blockNumber, receipts[1]!.blockNumber);
      assert.strictEqual(yield* vault.balanceOf(alice), 40n);
      // their gas was measured in one request, since the second depends on the first
      assert.strictEqual(requests.count("eth_simulateV1"), 1);
      assert.strictEqual(requests.count("eth_estimateGas"), 0);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("on a node that cannot measure them together: one by one, each mined first", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { alice, vault, calls } = yield* depositing();
      yield* mining;
      const receipts = yield* Tx.send(calls).pipe(
        requests.provide,
        Refusing.over({ methods: ["eth_simulateV1"] }),
      );
      assert.strictEqual(receipts.length, 2);
      assert.isBelow(Number(receipts[0]!.blockNumber), Number(receipts[1]!.blockNumber));
      assert.strictEqual(yield* vault.balanceOf(alice), 40n);
      assert.strictEqual(requests.count("eth_simulateV1"), 1);
      assert.strictEqual(requests.count("eth_estimateGas"), 2);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect('batch: "atomic" fails before anything is signed', () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { calls } = yield* depositing();
      const error = yield* Tx.send(calls, { batch: "atomic" }).pipe(Effect.flip, requests.provide);
      assert.instanceOf(error, Tx.Unsupported);
      assert.strictEqual(error.reason, "atomic");
      assert.strictEqual(requests.count("eth_sendRawTransaction"), 0);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a call that would revert is found before anything is sent, with its place", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { alice, token, vault, vaultAt } = yield* setup;
      const calls = [token.approve(vaultAt, 1000n), vault.deposit(CAP + 1n, alice)] as const;
      const error = yield* Tx.send(calls).pipe(Effect.flip, requests.provide);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.deepStrictEqual(error.receipts, []);
      assert.strictEqual(requests.count("eth_sendRawTransaction"), 0);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("Tx.send: one signature per call", (it) => {
  const each = (alice: Address.Address) => TestSigner.layer({ accounts: [alice] });

  it.effect("a list of transaction fields has one set per call, whatever the steps", () =>
    Effect.gen(function* () {
      const { alice, calls } = yield* depositing();
      const receipts = yield* Tx.send(calls, {
        transaction: [{ gas: 250_000n }, { gas: 350_000n }],
      }).pipe(Effect.provide(each(alice)));
      const sent = yield* Effect.forEach(receipts, (receipt) =>
        Eth.getTransactionByHash(receipt.transactionHash),
      );
      assert.deepStrictEqual(
        sent.map((transaction) => transaction?.gas),
        [250_000n, 350_000n],
      );
    }).pipe(quickly),
  );

  it.effect("a later call that would revert: its place among the calls, after what was mined", () =>
    Effect.gen(function* () {
      const { alice, token, vault, vaultAt } = yield* setup;
      const calls = [token.approve(vaultAt, 1000n), vault.deposit(CAP + 1n, alice)] as const;
      const error = yield* Tx.send(calls).pipe(Effect.flip, Effect.provide(each(alice)));
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      // the approval was signed and mined before the deposit was looked at
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.status),
        ["success"],
      );
      assert.strictEqual(yield* token.allowance(alice, vaultAt), 1000n);
      assert.include(error.message, "The call at index 1 reverted");
    }).pipe(quickly),
  );

  it.effect("waited for step by step, the same call is counted in its step: 0, not 1", () =>
    Effect.gen(function* () {
      const { alice, token, vault, vaultAt } = yield* setup;
      const calls = [token.approve(vaultAt, 1000n), vault.deposit(CAP + 1n, alice)] as const;
      const transaction = { gas: 300_000n };
      const stepByStep = Effect.gen(function* () {
        const [approval, deposit] = yield* Tx.plan(calls, { batch: "never" });
        yield* Tx.wait(yield* Tx.submit(approval!, { transaction }));
        // the wait is given the transactions of this step alone: the deposit is its first call
        const pending = yield* Tx.submit(deposit!, { transaction });
        return yield* Effect.flip(Tx.wait(pending, { errors: Err.of(deposit!.calls) }));
      });
      const error = yield* stepByStep.pipe(Effect.provide(each(alice)));
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 0);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
    }).pipe(quickly),
  );

  it.effect("a failure placed among the calls keeps what else it holds: what a node said", () =>
    Effect.gen(function* () {
      const { alice, vaultAt, calls } = yield* depositing();
      const cause = RpcError.fromWire({ code: -32015, message: "out of gas" });
      const reason = Err.decode([], "0x");
      const outOfGas = new Tx.Reverted({ reason, call: 0, receipts: [], cause });
      // The signer sends the approval, and fails the deposit as one call of its own that a
      // node spoke of: what send places is the call and the receipts, and the rest is kept.
      const failing = Effect.updateService(Signer.Signer, (signer) => ({
        ...signer,
        submit: (request) =>
          request.calls[0]?.to === vaultAt
            ? Effect.fail(outOfGas as never)
            : signer.submit(request),
      }));
      const error = yield* Tx.send(calls).pipe(Effect.flip, failing, Effect.provide(each(alice)));
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.status),
        ["success"],
      );
      assert.strictEqual(error.reason, reason);
      assert.strictEqual(error.cause, cause);
      assert.strictEqual(
        error.message,
        "The call at index 1 reverted: Reverted without data (the node said: out of gas)",
      );
    }).pipe(quickly),
  );

  it.effect("a later call that reverts in its block: the same, with its receipt too", () =>
    Effect.gen(function* () {
      const { alice, token, vault, vaultAt } = yield* setup;
      const calls = [token.approve(vaultAt, 1000n), vault.deposit(CAP + 1n, alice)] as const;
      const error = yield* Tx.send(calls, { transaction: { gas: 300_000n } }).pipe(
        Effect.flip,
        Effect.provide(each(alice)),
      );
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.status),
        ["success", "reverted"],
      );
    }).pipe(quickly),
  );
});
