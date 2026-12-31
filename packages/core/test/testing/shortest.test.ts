// The shortest whole test of an app that reads, that sends with a key and that connects a wallet,
// with no node. `shortest.anvil.test.ts` has the same three with one.
import { assert, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Address, Connection, Eip1193, Erc20, Signer, Tx, Wallets } from "../../src/index.ts";
import { MockProvider, TestSigner, TestWallet } from "../../src/testing.ts";

const [alice, bob] = TestSigner.accounts;
const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");

it.effect("reads", () => {
  const provider = MockProvider.make([
    MockProvider.read(Erc20.balanceOf, () => Effect.succeed(7n), { at: USDC }),
  ]);
  return Effect.gen(function* () {
    assert.strictEqual(yield* Erc20(USDC).balanceOf(alice), 7n);
  }).pipe(Effect.provide(Eip1193.layer(provider)));
});

it.effect("sends with a key", () => {
  const provider = MockProvider.make(MockProvider.node());
  const Key = Signer.privateKey(TestSigner.keys[0]);
  return Effect.gen(function* () {
    const receipt = yield* Tx.send({ to: bob, value: 1n });
    assert.strictEqual(receipt.status, "success");
  }).pipe(Effect.provide(Layer.merge(Key, Eip1193.layer(provider))));
});

it.effect("connects a wallet", () => {
  const provider = MockProvider.make(MockProvider.node());
  return Effect.gen(function* () {
    const { wallet } = yield* TestWallet.make({ accounts: [alice] });
    const Page = Connection.page({ wallets: Wallets.of([wallet]), remember: false });
    const receipt = yield* Effect.gen(function* () {
      yield* Connection.connect(wallet);
      return yield* Tx.send({ to: bob, value: 1n });
    }).pipe(Effect.provide(Page));
    assert.strictEqual(receipt.from, alice);
  }).pipe(Effect.provide(Eip1193.layer(provider)));
});
