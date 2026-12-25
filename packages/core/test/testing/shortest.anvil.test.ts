// The three tests of `shortest.test.ts`, on a node.
import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { Call, Signer, Tx } from "../../src/index.ts";
import { AnvilNode, TestSigner, TestWallet } from "../../src/testing.ts";

const [alice, bob] = TestSigner.accounts;

const Node = AnvilNode.http().pipe(
  Layer.provideMerge(AnvilNode.layer({ reuse: true })),
  Layer.provide(NodeServices.layer),
);
// the first key of anvil: everybody knows it
const Key = Signer.privateKey(
  Redacted.make("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"),
);

layer(Node, { buildPerTest: true, excludeTestServices: true })("an app, on anvil", (it) => {
  it.effect("reads", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Call.balance(alice), 10_000n * 10n ** 18n);
    }),
  );

  it.effect("sends with a key", () =>
    Effect.gen(function* () {
      const receipt = yield* Tx.send({ to: bob, value: 1n });
      assert.strictEqual(receipt.status, "success");
    }).pipe(Effect.provide(Key)),
  );

  it.effect("connects a wallet", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const receipt = yield* Tx.send({ to: bob, value: 1n }).pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
      );
      assert.strictEqual(receipt.from, alice);
    }),
  );
});
