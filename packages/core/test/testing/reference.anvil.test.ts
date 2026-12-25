import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Signer, Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestSigner } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";

// `reference/testing/test-signer`: what its examples ask of the signer, driven through the
// `Signer` service itself. The page sends with `Tx`, and its examples run as it has them in
// `test/tx/reference.signer.anvil.test.ts`.

anvil("reference: TestSigner", (it) => {
  it.effect("is sent from the signer's first account", () =>
    Effect.gen(function* () {
      const [alice, bob] = TestSigner.accounts;
      const signer = yield* Signer.Sender;
      const pending = yield* signer.submit({
        calls: [{ to: bob, data: "0x", value: 1n }],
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
      const [, bob] = TestSigner.accounts;
      const whale = yield* Address.make("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
      yield* Anvil.setBalance(whale, 10n ** 18n);
      yield* Anvil.impersonateAccount(whale);
      const hash = yield* Effect.gen(function* () {
        const signer = yield* Signer.Sender;
        const from = yield* Signer.address;
        const chainId = yield* Transport.chainId;
        const calls = [{ to: bob, data: "0x", value: 1n }] as const;
        const pending = yield* signer.submit({ calls, atomic: true, from, chainId });
        return pending._tag === "Transactions" ? pending.hashes[0]! : undefined;
      }).pipe(Effect.provide(TestSigner.layer({ accounts: [whale] })));
      assert.strictEqual((yield* Eth.getTransactionByHash(hash!))?.from, whale);
    }),
  );
});
