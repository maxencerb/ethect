import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Eip1193, Signer, Transport } from "../../src/index.ts";
import { Anvil, Eth, Wallet } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";

// `reference/testing/test-wallet`: its transfer and what the app sent, run as the page has
// them. Only the node differs: here it is the one of the harness.
//
// `reference/testing/test-signer`: what its examples ask of the signer, driven through the
// `Signer` service itself. The page sends with `Tx`, and its examples run as it has them in
// `test/tx/reference.signer.anvil.test.ts`.

anvil("reference: TestWallet", (it) => {
  it.effect("is sent when the user approves", () =>
    Effect.gen(function* () {
      const [alice, bob] = yield* Eth.accounts();
      const wallet = yield* TestWallet.make({ accounts: [alice!] });
      // the app talks to the wallet, as it does to `window.ethereum`
      const App = Eip1193.layer(wallet.provider);
      const hash = yield* Wallet.sendTransaction({ to: bob!, value: 1n }).pipe(Effect.provide(App));
      assert.strictEqual((yield* Eth.getTransactionByHash(hash))?.from, alice);
    }),
  );

  it.effect("is not sent when the user refuses", () =>
    Effect.gen(function* () {
      const [alice, bob] = yield* Eth.accounts();
      const wallet = yield* TestWallet.make({
        accounts: [alice!],
        approve: (request) => Effect.succeed(request.method !== "eth_sendTransaction"),
      });
      const sent = yield* Wallet.sendTransaction({ to: bob!, value: 1n }).pipe(
        Effect.as(true),
        Effect.catchReason("RpcError", "UserRejectedRequest", () => Effect.succeed(false)),
        Effect.provide(Eip1193.layer(wallet.provider)),
      );
      assert.isFalse(sent);
      assert.strictEqual(yield* Eth.getTransactionCount(alice!, "pending"), 0);
    }),
  );

  it.effect("remembers what the app sent", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const wallet = yield* TestWallet.make({ accounts: [alice!] });
      yield* Wallet.requestAccounts().pipe(Effect.provide(Eip1193.layer(wallet.provider)));
      yield* Eth.blockNumber().pipe(Effect.provide(Eip1193.layer(wallet.provider)));
      assert.deepStrictEqual(yield* wallet.requests, [
        { method: "eth_requestAccounts", params: [] },
        { method: "eth_blockNumber", params: [] },
      ]);
    }),
  );
});

anvil("reference: TestSigner", (it) => {
  it.effect("is sent from the signer's first account", () =>
    Effect.gen(function* () {
      const [alice, bob] = yield* Eth.accounts();
      const signer = yield* Signer.Sender;
      const pending = yield* signer.submit({
        calls: [{ to: bob!, data: "0x", value: 1n }],
        atomic: true,
        from: yield* Signer.address,
        chainId: yield* Transport.chainId,
      });
      assert.strictEqual(pending._tag, "Transactions");
      assert.strictEqual(pending.from, alice);
    }).pipe(Effect.provide(TestSigner.layer({ unattended: true }))),
  );

  it.effect("sends as an account the node was told to unlock", () =>
    Effect.gen(function* () {
      const [, bob] = yield* Eth.accounts();
      const whale = yield* Address.make("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
      yield* Anvil.setBalance(whale, 10n ** 18n);
      yield* Anvil.impersonateAccount(whale);
      const hash = yield* Effect.gen(function* () {
        const signer = yield* Signer.Sender;
        const from = yield* Signer.address;
        const chainId = yield* Transport.chainId;
        const calls = [{ to: bob!, data: "0x", value: 1n }] as const;
        const pending = yield* signer.submit({ calls, atomic: true, from, chainId });
        return pending._tag === "Transactions" ? pending.hashes[0]! : undefined;
      }).pipe(Effect.provide(TestSigner.layer({ accounts: [whale] })));
      assert.strictEqual((yield* Eth.getTransactionByHash(hash!))?.from, whale);
    }),
  );
});
