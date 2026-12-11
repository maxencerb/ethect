import { assert } from "@effect/vitest";
import { Effect, Fiber, Schedule } from "effect";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc20,
  Err,
  Fn,
  Signer,
  Tx,
  type _,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import type { Receipt } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { Alice } from "../signer/local/kit.ts";
import { CAP, quickly, setup } from "./kit.ts";

// The examples of the pages under `reference/tx/`, run as the pages have them. Only what
// surrounds them differs: the node is the one of the harness, the key is anvil's first, and
// the contracts are the fixtures.

// --- `vault.ts` and `token.ts`, as the pages define them -------------------------------------

class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}

const Token = Contract.make({
  approve: Fn.nonpayable<[spender: _, amount: _]>()("approve", {
    inputs: [Abi.address, Abi.uint256],
    output: Abi.bool,
  }),
  transfer: Fn.nonpayable<[to: _, amount: _]>()("transfer", {
    inputs: [Abi.address, Abi.uint256],
    output: Abi.bool,
  }),
});

const Vault = Contract.make({
  deposit: Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
    inputs: [Abi.uint256, Abi.address],
    output: Abi.uint256,
  }),
  ExceededMaxDeposit,
});

/** The addresses the examples take: the fixture token as their USDC, and the vault over it. */
const addresses = Effect.map(setup, ({ alice, bob, token, vault }) => ({
  me: alice,
  to: bob,
  usdc: token,
  vault,
  shares: (owner: Address.Address) => Call.read({ to: vault, data: Erc20.balanceOf(owner) }),
  balance: (owner: Address.Address) => Call.read({ to: token, data: Erc20.balanceOf(owner) }),
}));

/** Mines a block every 30 ms beside the test, on a node that mines none by itself. */
const mining = Effect.gen(function* () {
  yield* Chain.automine(false);
  yield* Effect.forkScoped(Effect.repeat(Chain.mine(), Schedule.spaced("30 millis")));
});

anvil("reference: Tx.send", (it) => {
  it.effect("deposit.ts: an approval and a deposit, one receipt each", () =>
    Effect.gen(function* () {
      const { usdc, vault, shares } = yield* addresses;
      const program = Effect.gen(function* () {
        const me = yield* Signer.address;
        const amount = 100n;

        // Signed, sent, and waited for. With a key: one receipt per call.
        const receipts = yield* Tx.send([
          { to: usdc, data: Token.approve(vault, amount) },
          { to: vault, data: Vault.deposit(amount, me) },
        ]);
        return receipts.map((receipt) => receipt.blockNumber);
      });
      const blocks = yield* program;
      assert.strictEqual(blocks.length, 2);
      assert.strictEqual(yield* shares(yield* Signer.address), 100n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("one call, ether, and many at once", () =>
    Effect.gen(function* () {
      const { usdc, to, balance } = yield* addresses;
      const pay = (usdc: Address.Address, to: Address.Address) =>
        Tx.send({ to: usdc, data: Token.transfer(to, 100n) });
      assert.strictEqual((yield* pay(usdc, to)).status, "success");

      const tip = (to: Address.Address) => Tx.send({ to, value: 10n ** 17n });
      const before = yield* Eth.getBalance(to, "latest");
      yield* tip(to);
      assert.strictEqual(yield* Eth.getBalance(to, "latest"), before + 10n ** 17n);

      const payAll = (usdc: Address.Address, recipients: ReadonlyArray<Address.Address>) =>
        Effect.forEach(recipients, (to) => Tx.send({ to: usdc, data: Token.transfer(to, 1n) }), {
          concurrency: 20,
        });
      const receipts = yield* payAll(
        usdc,
        Array.from({ length: 20 }, () => to),
      );
      assert.strictEqual(receipts.length, 20);
      assert.strictEqual(yield* balance(to), 120n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("failures: the vault's own error, as a sentence", () =>
    Effect.gen(function* () {
      const { me, vault } = yield* addresses;
      const deposit = (vault: Address.Address, amount: bigint, me: Address.Address) =>
        Tx.send({ to: vault, data: Vault.deposit(amount, me) }).pipe(
          Effect.catchTag("SignerRejected", () =>
            Effect.succeed("You refused the transaction" as const),
          ),
          // the vault's own error: its fields are typed
          Effect.catchReason("TxReverted", "ERC4626ExceededMaxDeposit", (reason) =>
            Effect.succeed(`The vault takes ${reason.max} more` as const),
          ),
        );
      assert.strictEqual(yield* deposit(vault, CAP + 1n, me), "The vault takes 100 more");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("send.ts: the loop it is gives the same receipts", () =>
    Effect.gen(function* () {
      const { me, usdc, vault, shares } = yield* addresses;
      const send = (calls: ReadonlyArray<Call.Call<unknown, unknown>>, options?: Tx.SendOptions) =>
        Effect.gen(function* () {
          const steps = yield* Tx.plan(calls, options); // one step per signature
          const receipts: Array<Receipt.Receipt> = [];
          for (const step of steps) {
            const pending = yield* Tx.submit(step, options); // one signature
            const errors = Err.of(step.calls); // what a revert may be
            receipts.push(...(yield* Tx.wait(pending, { ...options, errors }))); // in a block
          }
          return receipts;
        });
      const calls = [
        { to: usdc, data: Token.approve(vault, 7n) },
        { to: usdc, data: Token.transfer(vault, 7n) },
      ];
      const receipts = yield* send(calls, { batch: "never" });
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success", "success"],
      );
      assert.strictEqual(yield* shares(me), 0n);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("reference: Tx.plan and Tx.submit", (it) => {
  it.effect("steps.ts: one step with a local key, signed and waited for", () =>
    Effect.gen(function* () {
      const { me, usdc, vault, shares } = yield* addresses;
      const deposit = (
        usdc: Address.Address,
        vault: Address.Address,
        amount: bigint,
        me: Address.Address,
      ) =>
        Effect.gen(function* () {
          const calls = [
            { to: usdc, data: Token.approve(vault, amount) },
            { to: vault, data: Vault.deposit(amount, me) },
          ];
          const steps = yield* Tx.plan(calls);
          for (const step of steps) {
            const pending = yield* Tx.submit(step); // one signature
            yield* Tx.wait(pending);
          }
          return steps.length;
        });
      assert.strictEqual(yield* deposit(usdc, vault, 40n, me), 1);
      assert.strictEqual(yield* shares(me), 40n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("pay.ts: signed and sent, then waited for as deep as asked", () =>
    Effect.gen(function* () {
      const { usdc, to } = yield* addresses;
      const pay = (usdc: Address.Address, to: Address.Address) =>
        Effect.gen(function* () {
          const pending = yield* Tx.submit({ to: usdc, data: Token.transfer(to, 1_000n) });
          // Signed and sent. Whether it is in a block is another question:
          const [receipt] = yield* Tx.wait(pending, { confirmations: 5 });
          return receipt;
        });
      yield* mining;
      const receipt = yield* pay(usdc, to);
      assert.isAtLeast(Number((yield* Eth.blockNumber()) - receipt!.blockNumber) + 1, 5);
    }).pipe(Effect.provide(Alice), quickly),
  );

  // --- `stuck.ts`, as the page has it --------------------------------------------------------

  const twice = (fee?: bigint) => (fee === undefined ? undefined : fee * 2n);

  /** Twice the fees it went out with: most nodes replace a transaction only a tenth above. */
  const raised = ({ maxFeePerGas, maxPriorityFeePerGas, gasPrice }: Tx.Fields): Tx.Fields => ({
    maxFeePerGas: twice(maxFeePerGas),
    maxPriorityFeePerGas: twice(maxPriorityFeePerGas),
    // a transaction priced the old way has this one, and neither of the two above
    gasPrice: twice(gasPrice),
  });

  /** The same call at the same nonce and gas, with more fees: it takes the place of the first. */
  const bump = (call: Call.Call<unknown, unknown>, sent: Tx.Fields) =>
    Tx.submit(call, { transaction: { ...sent, ...raised(sent) } });

  /** Nothing, sent to yourself at that nonce: the first transaction never runs. */
  const cancel = (me: Address.Address, sent: Tx.Fields) =>
    Tx.submit(
      { to: me },
      {
        transaction: { nonce: sent.nonce, gas: 21_000n, ...raised(sent) },
      },
    );

  /** What the first transaction of a pending went out with, when its signer said. */
  const sentOf = (pending: Tx.Pending) =>
    pending._tag === "Transactions" ? pending.fields?.[0] : undefined;

  // -------------------------------------------------------------------------------------------

  /** A transfer that stays in the pool: no block is mined until the test mines one. */
  const stuckTransfer = (fields: Tx.Fields = {}) =>
    Effect.gen(function* () {
      const kit = yield* addresses;
      yield* Chain.automine(false);
      const call = { to: kit.usdc, data: Token.transfer(kit.to, 1n) };
      const pending = yield* Tx.submit(call, { transaction: fields });
      // nothing was kept aside: what it went out with is in what `Tx.submit` gave
      return { ...kit, call, pending, sent: sentOf(pending)! };
    });

  const hashOf = (pending: Tx.Pending) => (pending as Tx.Transactions).hashes[0]!;

  it.effect("a stuck transaction: bumped with what Tx.submit gave, and the first names it", () =>
    Effect.gen(function* () {
      const { to, balance, call, pending, sent } = yield* stuckTransfer();
      const waiting = yield* Effect.forkChild(Tx.wait(pending));
      const bumped = yield* bump(call, sent);
      const done = yield* Effect.forkChild(Tx.wait(bumped));
      yield* Effect.forkScoped(Effect.repeat(Chain.mine(), Schedule.spaced("30 millis")));
      assert.strictEqual((yield* Fiber.join(done)).length, 1);
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.strictEqual(error.replacedBy, hashOf(bumped));
      assert.strictEqual(yield* balance(to), 1n);
      // the same nonce and the same gas, and twice both fees
      const [first, second] = [sent, sentOf(bumped)!];
      assert.deepStrictEqual(second, {
        nonce: first.nonce,
        gas: first.gas,
        maxFeePerGas: first.maxFeePerGas! * 2n,
        maxPriorityFeePerGas: first.maxPriorityFeePerGas! * 2n,
      });
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a stuck transaction: cancelled with nothing, sent to yourself", () =>
    Effect.gen(function* () {
      const { me, to, balance, pending, sent } = yield* stuckTransfer();
      const waiting = yield* Effect.forkChild(Tx.wait(pending));
      const cancelled = yield* cancel(me, sent);
      const done = yield* Effect.forkChild(Tx.wait(cancelled));
      yield* Effect.forkScoped(Effect.repeat(Chain.mine(), Schedule.spaced("30 millis")));
      const [receipt] = yield* Fiber.join(done);
      assert.deepStrictEqual([receipt?.to, receipt?.status], [me, "success"]);
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.strictEqual(error.replacedBy, hashOf(cancelled));
      assert.strictEqual(yield* balance(to), 0n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a stuck transaction priced by its gas price: that is the fee that is raised", () =>
    Effect.gen(function* () {
      const { to, balance, call, sent } = yield* stuckTransfer({ type: "legacy" });
      assert.deepStrictEqual(Object.keys(sent).sort(), ["gas", "gasPrice", "nonce", "type"]);
      const bumped = yield* bump(call, sent);
      yield* Chain.mine();
      const [receipt] = yield* Tx.wait(bumped);
      assert.strictEqual(receipt?.transactionHash, hashOf(bumped));
      const mined = yield* Eth.getTransactionByHash(hashOf(bumped));
      assert.strictEqual(mined?.type === "legacy" && mined.gasPrice, sent.gasPrice! * 2n);
      assert.strictEqual(yield* balance(to), 1n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a wallet says the hash alone: there is nothing to bump with", () =>
    Effect.gen(function* () {
      const { me, usdc, to } = yield* addresses;
      const wallet = yield* TestWallet.make({ accounts: [me] });
      const pending = yield* Tx.submit({ to: usdc, data: Token.transfer(to, 1n) }).pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
      );
      assert.strictEqual(pending._tag, "Transactions");
      assert.isUndefined(sentOf(pending));
      assert.notProperty(pending, "fields");
    }),
  );
});

anvil("reference: the failures of Tx", (it) => {
  it.effect("each failure by its tag, and every other by its message", () =>
    Effect.gen(function* () {
      const { me, usdc, vault } = yield* addresses;
      const outcome = (calls: ReadonlyArray<Call.Call<unknown, unknown>>) =>
        Tx.send(calls).pipe(
          Effect.map((receipts) => `Mined: ${receipts.length} receipts`),
          Effect.catchTags({
            SignerRejected: () => Effect.succeed("You refused to sign"),
            TxReverted: (error) =>
              Effect.succeed(`Reverted, after ${error.receipts.length} receipts`),
            TxDropped: (error) =>
              Effect.succeed(`Replaced by ${error.replacedBy ?? "nothing known"}`),
            TxPartial: (error) => Effect.succeed(`Stopped at call ${error.failedAt}`),
          }),
          // every failure has a message
          Effect.catch((error) => Effect.succeed(error.message)),
        );
      const approve = { to: usdc, data: Token.approve(vault, 1000n) };
      assert.strictEqual(yield* outcome([approve]), "Mined: 1 receipts");
      // the error of the vault is not declared by raw bytes, which declare none: a plain revert
      const data = yield* Fn.encode(Vault.deposit(CAP + 1n, me));
      assert.strictEqual(yield* outcome([{ to: vault, data }]), "Reverted, after 0 receipts");
      const refusal = yield* outcome([approve]).pipe(
        Effect.provideService(Signer.Sender, {
          ...(yield* Signer.Sender),
          submit: () => Effect.fail(new Signer.Error({ reason: "Disconnected", message: "gone" })),
        }),
      );
      assert.strictEqual(refusal, "gone");
    }).pipe(Effect.provide(Alice), quickly),
  );
});
