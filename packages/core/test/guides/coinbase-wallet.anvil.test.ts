import { assert } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Option } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { anvil as local } from "../../src/chains.ts";
import { CoinbaseWallet } from "../../src/coinbase.ts";
import { Connection, Tx, Wallets } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestCoinbase } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { ethect, eventually, last } from "./ethect.ts";

// The guide `guides/coinbase-wallet`, run without React and without a browser: `Sources` is the
// one of its `wallets.ts`, over the popup of a test and a store in memory. `PopupButton` is run
// as what its hook gives it, and what its two buttons run.

const Sources = (coinbase: TestCoinbase.TestCoinbase, list = CoinbaseWallet.wallets) =>
  Wallets.all(Wallets.browser, list).pipe(
    Layer.provideMerge(
      CoinbaseWallet.onPopup({
        metadata: { name: "Test dapp", icons: ["https://example.com/icon.png"] },
        chains: [local],
      }),
    ),
    Layer.provide([coinbase.layer, KeyValueStore.layerMemory]),
  );

const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

anvil("guide: Coinbase Wallet with a passkey", (it) => {
  it.effect("the picker lists it, and a blocked payment waits for a button", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const coinbase = yield* TestCoinbase.make({ accounts: [alice], chains: [local] });
      const { click, run, useStream, useWallets } = yield* ethect(Sources(coinbase));
      const wallets = useWallets();
      yield* eventually(() => last(wallets.renders).length === 1);
      const [wallet] = last(wallets.renders);
      assert.strictEqual(wallet!.name, "Coinbase Wallet");
      assert.isTrue(Exit.isSuccess(yield* click(Connection.connect(wallet!))));

      const button = useStream(CoinbaseWallet.blocked, undefined);
      yield* eventually(() => button.renders.length === 2);
      yield* coinbase.block(true);
      const paid = run(Tx.send({ to: bob, value: 1n }));
      yield* eventually(() => last(button.renders) !== undefined);
      // `open` is blocked too: the button stays
      yield* click(last(button.renders)!.open);
      assert.strictEqual(yield* coinbase.opened, 1);
      assert.isDefined(last(button.renders));

      yield* coinbase.block(false);
      yield* click(last(button.renders)!.open);
      const exit = yield* Effect.promise(() => paid);
      assert.isTrue(Exit.isSuccess(exit) && exit.value.status === "success");
      assert.isUndefined(last(button.renders));

      // Cancel: the user said no
      yield* coinbase.block(true);
      const given = run(Tx.send({ to: bob, value: 1n }));
      yield* eventually(() => last(button.renders) !== undefined);
      yield* click(last(button.renders)!.cancel);
      const refused = yield* Effect.promise(() => given);
      const error = Exit.isFailure(refused)
        ? Option.getOrUndefined(Cause.findErrorOption(refused.cause))
        : undefined;
      assert.strictEqual(error?._tag, "SignerRejected");

      // Without the button, a blocked request does not wait
      button.unmount();
      const alone = yield* click(Tx.send({ to: bob, value: 1n }));
      assert.isTrue(Exit.isFailure(alone));
    }),
  );

  it.effect("renamed, and an optional paymaster", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const coinbase = yield* TestCoinbase.make({ accounts: [alice], chains: [local] });
      const renamed = CoinbaseWallet.wallets.pipe(
        Wallets.map((wallet) => ({ ...wallet, name: "Coinbase Wallet (passkey)" })),
      );
      const { click } = yield* ethect(Sources(coinbase, renamed));
      const exit = yield* click(
        Effect.gen(function* () {
          const [wallet] = yield* Wallets.get;
          assert.strictEqual(wallet!.name, "Coinbase Wallet (passkey)");
          yield* Connection.connect(wallet!);
          return yield* Tx.send(
            { to: bob, value: 1n },
            {
              capabilities: {
                paymasterService: { url: "https://paymaster.example.com", optional: true },
              },
            },
          );
        }),
      );
      assert.isTrue(Exit.isSuccess(exit) && exit.value.status === "success");
    }),
  );
});
