import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Call, Fn, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestSigner } from "../../src/testing.ts";
import {
  ExceededMaxDeposit,
  InsufficientAllowance,
  Token,
  Vault,
} from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { ANVIL, CAP, sendNow, setup } from "./kit.ts";

/** What sending would have cost a request: nothing of these was asked. */
const sent = (requests: ReturnType<typeof Counting.make>) =>
  requests.count("eth_sendTransaction") + requests.count("eth_sendRawTransaction");

anvil("Tx.submit: one signature", (it) => {
  it.effect("hands one call to the network, and does not wait for a block", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      yield* Chain.automine(false);
      const pending = yield* Tx.submit({ to: token, data: Token.transfer(bob, 10n) });
      assert.strictEqual(pending._tag, "Transactions");
      assert.deepStrictEqual([pending.from, pending.chainId], [alice, ANVIL]);
      assert.strictEqual((pending as Tx.Transactions).hashes.length, 1);
      // it is in the pool, and in no block
      assert.strictEqual(yield* Call.read({ to: token, data: Token.balanceOf(bob) }), 0n);
      yield* Chain.mine();
      assert.strictEqual(yield* Call.read({ to: token, data: Token.balanceOf(bob) }), 10n);
    }).pipe(Effect.provide(TestSigner.layer())),
  );

  it.effect("takes a step as it is: its sender, not the one of the options", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const [step] = yield* Tx.plan({ to: token, data: Token.transfer(bob, 10n) });
      const pending = yield* Tx.submit(step!, { from: bob });
      assert.strictEqual(pending.from, alice);
    }).pipe(Effect.provide(TestSigner.layer())),
  );

  it.effect("sends as the account asked for, when given calls", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      yield* sendNow(alice, { to: token, data: Token.mint(bob, 5n) });
      const pending = yield* Tx.submit(
        { to: token, data: Token.transfer(alice, 5n) },
        { from: bob },
      );
      assert.strictEqual(pending.from, bob);
      const [receipt] = yield* Tx.wait(pending);
      assert.strictEqual(receipt?.from, bob);
    }).pipe(Effect.provide(TestSigner.layer())),
  );

  it.effect("several calls on a signer that sends them together: one hash per call", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const pending = yield* Tx.submit(
        [
          { to: token, data: Token.approve(vault, 40n) },
          { to: vault, data: Vault.deposit(40n, alice) },
        ],
        {
          // the second call depends on the first: its gas cannot be measured before it is mined
          transaction: [{}, { gas: 200_000n }],
        },
      );
      assert.strictEqual((pending as Tx.Transactions).hashes.length, 2);
      yield* Tx.wait(pending);
      assert.strictEqual(yield* Call.read({ to: vault, data: Vault.balanceOf(alice) }), 40n);
    }).pipe(Effect.provide(TestSigner.layer({ unattended: true }))),
  );

  it.effect("several calls on a signer that runs them as one: a handle", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const pending = yield* Tx.submit([
        { to: token, data: Token.approve(vault, 40n) },
        { to: vault, data: Vault.deposit(40n, alice) },
      ]);
      assert.strictEqual(pending._tag, "Handle");
      yield* Tx.wait(pending);
      assert.strictEqual(yield* Call.read({ to: vault, data: Vault.balanceOf(alice) }), 40n);
    }).pipe(Effect.provide(TestSigner.layer({ atomic: "supported" }))),
  );

  it.effect("several calls on a signer that can do neither: refused, and nothing is sent", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { alice, token, vault } = yield* setup;
      const error = yield* Tx.submit([
        { to: token, data: Token.approve(vault, 40n) },
        { to: vault, data: Vault.deposit(40n, alice) },
      ]).pipe(Effect.flip, requests.provide);
      assert.strictEqual(error._tag, "TxUnsupported");
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason, "atomic");
      assert.strictEqual(sent(requests), 0);
    }).pipe(Effect.provide(TestSigner.layer())),
  );

  it.effect("no call is nothing to sign: no hash, and nothing asked", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { alice } = yield* setup;
      const pending = yield* Tx.submit([]).pipe(requests.provide);
      assert.deepStrictEqual(pending, {
        _tag: "Transactions",
        hashes: [],
        from: alice,
        chainId: ANVIL,
      });
      assert.deepStrictEqual(yield* Tx.wait(pending), []);
      assert.strictEqual(sent(requests), 0);
    }).pipe(Effect.provide(TestSigner.layer())),
  );
});

anvil("Tx.submit: a call that would revert", (it) => {
  it.effect("fails with the typed error of the vault, and nothing is sent", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { alice, token, vault } = yield* setup;
      yield* sendNow(alice, { to: token, data: Token.approve(vault, 1000n) });
      const before = yield* Eth.getTransactionCount(alice, "pending");
      const error = yield* Tx.submit({ to: vault, data: Vault.deposit(CAP + 1n, alice) }).pipe(
        Effect.flip,
        requests.provide,
      );
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 0);
      assert.deepStrictEqual(error.receipts, []);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.deepStrictEqual(
        [error.reason._tag, error.reason.receiver, error.reason.assets, error.reason.max],
        ["ERC4626ExceededMaxDeposit", alice, CAP + 1n, CAP],
      );
      assert.strictEqual(
        error.message,
        `The call at index 0 reverted: ERC4626ExceededMaxDeposit(receiver: ${alice}, assets: 101, max: 100)`,
      );
      assert.strictEqual(sent(requests), 0);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
    }).pipe(Effect.provide(TestSigner.layer())),
  );

  it.effect("the error is caught by its tag, as a read's is", () =>
    Effect.gen(function* () {
      const { alice, vault } = yield* setup;
      // nothing was approved: the token refuses to move
      const reason = yield* Tx.submit({ to: vault, data: Vault.deposit(1n, alice) }).pipe(
        Effect.as("sent" as const),
        Effect.catchTag("TxReverted", (error) => Effect.succeed(error.reason)),
      );
      assert.instanceOf(reason, InsufficientAllowance);
      assert.strictEqual(reason.needed, 1n);
    }).pipe(Effect.provide(TestSigner.layer())),
  );

  it.effect("says which call of several run as one, with that call's error", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const calls = [
        { to: token, data: Token.approve(vault, 1000n) },
        { to: vault, data: Vault.deposit(CAP + 1n, alice) },
      ] as const;
      const error = yield* Tx.submit(calls).pipe(Effect.flip);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      // all or nothing: the approval did not go either
      assert.strictEqual(yield* Call.read({ to: token, data: Token.allowance(alice, vault) }), 0n);
    }).pipe(Effect.provide(TestSigner.layer({ atomic: "supported" }))),
  );

  it.effect("a revert that is no declared error is a plain one", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      // the same call as bytes: a raw call declares no error to read the revert with
      const data = yield* Fn.encode(Token.transferFrom(alice, bob, 2n));
      const error = yield* Tx.submit({ to: token, data }, { from: bob }).pipe(Effect.flip);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.reason._tag, "RevertUnknown");
    }).pipe(Effect.provide(TestSigner.layer())),
  );
});
