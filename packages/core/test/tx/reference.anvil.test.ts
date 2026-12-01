import { assert } from "@effect/vitest";
import { Effect, Fiber, Schedule } from "effect";
import { Abi, type Address, Call, Contract, Err, Fn, Signer, Tx, type _ } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import type { Receipt } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { Alice } from "../signer/local/kit.ts";
import { CAP, fees, quickly, setup } from "./kit.ts";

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
const addresses = Effect.map(setup, ({ alice, bob, token, vault, vaultAt }) => ({
  me: alice,
  to: bob,
  usdc: token.name().to!,
  vault: vaultAt,
  shares: (owner: Address.Address) => vault.balanceOf(owner),
  balance: (owner: Address.Address) => token.balanceOf(owner),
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
          Token.at(usdc).approve(vault, amount),
          Vault.at(vault).deposit(amount, me),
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
        Tx.send(Token.at(usdc).transfer(to, 100n));
      assert.strictEqual((yield* pay(usdc, to)).status, "success");

      const tip = (to: Address.Address) => Tx.send(Call.make({ to, value: 10n ** 17n }));
      const before = yield* Eth.getBalance(to, "latest");
      yield* tip(to);
      assert.strictEqual(yield* Eth.getBalance(to, "latest"), before + 10n ** 17n);

      const payAll = (usdc: Address.Address, recipients: ReadonlyArray<Address.Address>) =>
        Effect.forEach(recipients, (to) => Tx.send(Token.at(usdc).transfer(to, 1n)), {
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
        Tx.send(Vault.at(vault).deposit(amount, me)).pipe(
          Effect.catchTag("Rejected", () => Effect.succeed("You refused the transaction" as const)),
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
      const calls = [Token.at(usdc).approve(vault, 7n), Token.at(usdc).transfer(vault, 7n)];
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
            Token.at(usdc).approve(vault, amount),
            Vault.at(vault).deposit(amount, me),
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
          const pending = yield* Tx.submit(Token.at(usdc).transfer(to, 1_000n));
          // Signed and sent. Whether it is in a block is another question:
          const [receipt] = yield* Tx.wait(pending, { confirmations: 5 });
          return receipt;
        });
      yield* mining;
      const receipt = yield* pay(usdc, to);
      assert.isAtLeast(Number((yield* Eth.blockNumber()) - receipt!.blockNumber) + 1, 5);
    }).pipe(Effect.provide(Alice), quickly),
  );

  /** What a transaction was sent with: enough to send another one in its place. */
  interface Sent {
    readonly nonce: number;
    readonly gas: bigint;
    readonly maxFeePerGas: bigint;
    readonly maxPriorityFeePerGas: bigint;
  }

  /** The same call at the same nonce, with twice the fees: it takes the place of the first. */
  const bump = (call: Call.Call<unknown, unknown>, sent: Sent) =>
    Tx.submit(call, {
      transaction: {
        nonce: sent.nonce,
        // Its gas too: a node may measure the call on top of the transaction it replaces.
        gas: sent.gas,
        // Most nodes replace a transaction only when both fees are at least a tenth higher.
        maxFeePerGas: sent.maxFeePerGas * 2n,
        maxPriorityFeePerGas: sent.maxPriorityFeePerGas * 2n,
      },
    });

  /** Nothing, sent to yourself at that nonce: the first transaction never runs. */
  const cancel = (me: Address.Address, sent: Sent) =>
    bump(Call.make({ to: me }), { ...sent, gas: 21_000n });

  const again = (usdc: Address.Address, to: Address.Address, sent: Sent) =>
    bump(Token.at(usdc).transfer(to, 1n), sent);

  /** A transfer that stays in the pool: no block is mined until the test mines one. */
  const stuckTransfer = Effect.gen(function* () {
    const kit = yield* addresses;
    yield* Chain.automine(false);
    const stuck: Sent = {
      nonce: yield* Eth.getTransactionCount(kit.me, "pending"),
      gas: 80_000n,
      ...fees,
    };
    const pending = yield* Tx.submit(Token.at(kit.usdc).transfer(kit.to, 1n), {
      transaction: { nonce: stuck.nonce, gas: stuck.gas, ...fees },
    });
    return { ...kit, stuck, pending };
  });

  it.effect("a stuck transaction: bumped, and the wait on the first one names the second", () =>
    Effect.gen(function* () {
      const { usdc, to, balance, stuck, pending } = yield* stuckTransfer;
      const waiting = yield* Effect.forkChild(Tx.wait(pending));
      const bumped = yield* again(usdc, to, stuck);
      const done = yield* Effect.forkChild(Tx.wait(bumped));
      yield* Effect.forkScoped(Effect.repeat(Chain.mine(), Schedule.spaced("30 millis")));
      assert.strictEqual((yield* Fiber.join(done)).length, 1);
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.strictEqual(error.replacedBy, (bumped as Tx.Transactions).hashes[0]);
      assert.strictEqual(yield* balance(to), 1n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a stuck transaction: cancelled with nothing, sent to yourself", () =>
    Effect.gen(function* () {
      const { me, to, balance, stuck } = yield* stuckTransfer;
      const cancelled = yield* cancel(me, stuck);
      yield* Chain.mine();
      yield* Tx.wait(cancelled);
      assert.strictEqual(yield* balance(to), 0n);
    }).pipe(Effect.provide(Alice), quickly),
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
            Rejected: () => Effect.succeed("You refused to sign"),
            TxReverted: (error) =>
              Effect.succeed(`Reverted, after ${error.receipts.length} receipts`),
            TxDropped: (error) =>
              Effect.succeed(`Replaced by ${error.replacedBy ?? "nothing known"}`),
            TxPartial: (error) => Effect.succeed(`Stopped at call ${error.failedAt}`),
          }),
          // every failure has a message
          Effect.catch((error) => Effect.succeed(error.message)),
        );
      const approve = Token.at(usdc).approve(vault, 1000n);
      assert.strictEqual(yield* outcome([approve]), "Mined: 1 receipts");
      // the error of the vault is not declared by a call of no error: a plain revert
      const { to, data } = yield* Call.encode(Vault.at(vault).deposit(CAP + 1n, me));
      assert.strictEqual(
        yield* outcome([Call.make({ to: to!, data })]),
        "Reverted, after 0 receipts",
      );
      const refusal = yield* outcome([approve]).pipe(
        Effect.provideService(Signer.Signer, {
          ...(yield* Signer.Signer),
          submit: () => Effect.fail(new Signer.Error({ reason: "Disconnected", message: "gone" })),
        }),
      );
      assert.strictEqual(refusal, "gone");
    }).pipe(Effect.provide(Alice), quickly),
  );
});
