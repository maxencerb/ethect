import { assert } from "@effect/vitest";
import { Effect, Fiber, Schedule } from "effect";
import { type Address, Call, Signer, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { Token, Vault } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { Alice } from "../signer/local/kit.ts";
import { fees, quickly, setup } from "./kit.ts";

// The examples of the signer pages that send (`reference/signer/private-key`, `nonces` and
// `wallet`) and of `reference/testing/test-signer`, run as the pages have them. Only the node,
// the key and the wallet differ.

/** The first two accounts of the node. */
const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

anvil("reference: Signer.privateKey and Signer.Nonces", (it) => {
  it.effect("script.ts: a transfer, signed with the key, sent and waited for", () =>
    Effect.gen(function* () {
      const { bob: to } = yield* users;
      const before = yield* Eth.getBalance(to, "latest");
      const program = Effect.gen(function* () {
        // Signed with the key, sent, and waited for: the receipt of the transfer.
        return yield* Tx.send({ to, value: 10n ** 15n });
      });
      const receipt = yield* program;
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(yield* Eth.getBalance(to, "latest"), before + 10n ** 15n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("twenty transfers at once, from one key: twenty nonces in a row", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const payAll = (recipients: ReadonlyArray<Address.Address>) =>
        Effect.forEach(recipients, (to) => Tx.send({ to, value: 1n }), {
          concurrency: 20,
        });
      const first = yield* Eth.getTransactionCount(alice, "latest");
      const receipts = yield* payAll(Array.from({ length: 20 }, () => bob));
      const sent = yield* Effect.forEach(receipts, (receipt) =>
        Eth.getTransactionByHash(receipt.transactionHash),
      );
      assert.deepStrictEqual(
        sent.map((transaction) => transaction!.nonce).sort((a, b) => a - b),
        Array.from({ length: 20 }, (_, index) => first + index),
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a stuck transaction, sent again at its nonce with twice the fees", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      /** What a transaction was sent with: enough to send another one in its place. */
      interface Sent {
        readonly nonce: number;
        readonly gas: bigint;
        readonly maxFeePerGas: bigint;
        readonly maxPriorityFeePerGas: bigint;
      }
      /** Sends `call` again at the nonce of a transaction that is stuck, with twice the fees. */
      const bump = (call: Call.Call<unknown, unknown>, sent: Sent) =>
        Tx.submit(call, {
          transaction: {
            nonce: sent.nonce,
            // its gas too: a node may measure the call on top of the transaction it replaces
            gas: sent.gas,
            // most nodes replace a transaction only when both fees are at least a tenth higher
            maxFeePerGas: sent.maxFeePerGas * 2n,
            maxPriorityFeePerGas: sent.maxPriorityFeePerGas * 2n,
          },
        });
      yield* Chain.automine(false);
      const call = { to: bob, value: 1n };
      const nonce = yield* Eth.getTransactionCount(alice, "pending");
      const sent: Sent = { nonce, gas: 21_000n, ...fees };
      const stuck = yield* Tx.submit(call, { transaction: sent });
      const again = yield* bump(call, sent);
      const waiting = yield* Effect.forkChild(Tx.wait(stuck));
      yield* Effect.forkScoped(Effect.repeat(Chain.mine(), Schedule.spaced("30 millis")));
      const [receipt] = yield* Tx.wait(again);
      assert.strictEqual(receipt?.status, "success");
      // its nonce was given by the signer: the first one is dropped, and names the second
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.strictEqual(error.replacedBy, receipt?.transactionHash);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("reference: Signer.wallet", (it) => {
  /** A wallet of the node's first account, and the signer over it. */
  const wallet = (options: Omit<TestWallet.Options, "accounts">) =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const made = yield* TestWallet.make({ accounts: [alice], ...options });
      return { made, sign: Effect.provide(Signer.wallet(made.provider)) };
    });

  const pay = (to: Address.Address, value: bigint) =>
    Tx.send(
      { to, value },
      {
        transaction: { gas: 21_000n }, // optional: what you set is not left to the wallet
      },
    ).pipe(
      // the user said no: nothing was sent
      Effect.catchTag("SignerRejected", () => Effect.succeed(undefined)),
    );

  it.effect("one call: sent with the gas that was set, when the user approves", () =>
    Effect.gen(function* () {
      const { bob } = yield* users;
      const { sign } = yield* wallet({});
      const receipt = yield* pay(bob, 5n).pipe(sign);
      const sent = yield* Eth.getTransactionByHash(receipt!.transactionHash);
      assert.deepStrictEqual([sent?.gas, sent?.value], [21_000n, 5n]);
    }).pipe(quickly),
  );

  it.effect("one call: nothing is sent when the user refuses", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const { sign } = yield* wallet({ approve: () => false });
      assert.isUndefined(yield* pay(bob, 5n).pipe(sign));
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 0);
    }).pipe(quickly),
  );

  it.effect("several calls as one: a handle, which the wallet is asked about", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const together = (calls: ReadonlyArray<Call.Call<unknown, unknown>>, id?: string) =>
        Effect.gen(function* () {
          // `id` is yours, to ask about the batch after a reload
          const pending = yield* Tx.submit(calls, id === undefined ? {} : { id });
          // { _tag: "Handle", kind: "eip5792", id, from, chainId }
          return yield* Tx.wait(pending); // asks the wallet where the batch stands, at each block
        });
      const { made, sign } = yield* wallet({ atomic: "supported" });
      const id = `0x${"b4".repeat(32)}`;
      const calls = [
        { to: token, data: Token.approve(vault, 40n) },
        { to: vault, data: Vault.deposit(40n, alice) },
      ];
      const receipts = yield* together(calls, id).pipe(sign);
      assert.strictEqual(receipts.length, 1);
      assert.strictEqual(yield* Call.read({ to: vault, data: Vault.balanceOf(alice) }), 40n);
      const asked = (yield* made.requests).filter(
        (request) => request.method === "wallet_getCallsStatus",
      );
      assert.deepStrictEqual(asked[0]?.params, [id]);
    }).pipe(quickly),
  );

  it.effect("a capability asked as optional: a wallet that cannot sponsor still sends", () =>
    Effect.gen(function* () {
      const { bob } = yield* users;
      const sponsored = (call: Call.Call<unknown, unknown>, url: string) =>
        Tx.send(call, {
          // with `optional`, a wallet that cannot sponsor still sends: as a plain transaction
          capabilities: { paymasterService: { url, optional: true } },
        });
      const { made, sign } = yield* wallet({});
      const receipt = yield* sponsored({ to: bob, value: 1n }, "https://paymaster.example").pipe(
        sign,
      );
      assert.strictEqual(receipt.status, "success");
      assert.include(
        (yield* made.requests).map((request) => request.method),
        "eth_sendTransaction",
      );
    }).pipe(quickly),
  );

  it.effect("a wallet on another chain, never asked to change: the app asks the user", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const made = yield* TestWallet.make({ accounts: [alice] });
      const { provider } = made;
      // Never asks the wallet to change chain.
      const Strict = Signer.wallet(provider, { onWrongChain: "fail" });

      const send = (call: Call.Call<unknown, unknown>) =>
        Tx.send(call).pipe(
          Effect.catchIf(
            (error) => error._tag === "SignerError" && error.reason === "ChainMismatch",
            () => Effect.succeed("ask the user to change chain" as const),
          ),
          Effect.provide(Strict),
        );
      yield* made.setChain(1);
      assert.strictEqual(yield* send({ to: bob, value: 1n }), "ask the user to change chain");
      assert.notInclude(
        (yield* made.requests).map((request) => request.method),
        "wallet_switchEthereumChain",
      );
    }).pipe(quickly),
  );
});

anvil("reference: TestSigner", (it) => {
  it.effect("transfer.test.ts: sent from the signer's first account, and waited for", () =>
    Effect.gen(function* () {
      const [alice, bob] = yield* Eth.accounts();
      // sent from the signer's first account, and waited for
      const receipt = yield* Tx.send({ to: bob!, value: 1n });
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(receipt.from, alice);
    }).pipe(Effect.provide(TestSigner.layer({ unattended: true })), quickly),
  );

  it.effect("several calls as one: a handle, then one receipt for them all", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const Batching = TestSigner.layer({ atomic: "supported" });

      const together = (calls: ReadonlyArray<Call.Call<unknown, unknown>>) =>
        Effect.gen(function* () {
          const pending = yield* Tx.submit(calls);
          // { _tag: "Handle", kind: "batch", id: the hash, from, chainId }
          return yield* Tx.wait(pending); // asks the signer its `status`, at each block
          // one receipt: the calls ran as one transaction
        }).pipe(Effect.provide(Batching));

      const receipts = yield* together([
        { to: token, data: Token.approve(vault, 40n) },
        { to: vault, data: Vault.deposit(40n, alice) },
      ]);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success"],
      );
      assert.strictEqual(yield* Call.read({ to: vault, data: Vault.balanceOf(alice) }), 40n);
    }).pipe(quickly),
  );

  it.effect("a call that would revert: found before anything is sent", () =>
    Effect.gen(function* () {
      const { alice, bob, vault } = yield* setup;
      const careful = (call: Call.Call<unknown, unknown>) =>
        Tx.submit(call).pipe(
          Effect.map((pending) => `sent: ${pending._tag}`),
          // `Tx.submit` reads the revert with the errors of the call: nothing was sent
          Effect.catchTag("TxReverted", (reverted) =>
            Effect.succeed(`call ${reverted.call} would revert: ${reverted.message}`),
          ),
        );
      const before = yield* Eth.getTransactionCount(alice, "pending");
      // nothing was approved: the token refuses to move
      assert.match(
        yield* careful({ to: vault, data: Vault.deposit(1n, alice) }),
        /^call 0 would revert: The call at index 0 reverted: ERC20InsufficientAllowance\(/,
      );
      assert.strictEqual(yield* careful({ to: bob, value: 1n }), "sent: Transactions");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before + 1);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );
});
