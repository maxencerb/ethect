/** Every kind of wallet in one list: installed, in a popup, and around the page. */
import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { anvil as local } from "../../src/chains.ts";
import { CoinbaseWallet } from "../../src/coinbase.ts";
import { Connection, Signer, Tx, Wallets } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { SafeApp } from "../../src/safe.ts";
import { TestCoinbase, TestSafe } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { quickly } from "../tx/kit.ts";
import { extension, page } from "./page.ts";

anvil("The wallets of an app, in a Safe", (it) => {
  it.effect("the Safe is connected, wherever it is in the list, and the others can be picked", () =>
    Effect.gen(function* () {
      const [alice, bob] = yield* Eth.accounts();
      const window = yield* page;
      const metamask = extension("io.metamask", "MetaMask");
      window.install(metamask);
      const coinbase = yield* TestCoinbase.make({ accounts: [alice!], chains: [local] });
      const safe = yield* TestSafe.make();

      // the page was last connected to Coinbase Wallet, out of a Safe
      const initial = {
        _tag: "Reconnecting",
        wallet: "com.coinbase.keys",
        accounts: [alice!],
        chainId: local.id,
      } as const;
      const App = Signer.connected().pipe(
        Layer.provideMerge(Connection.layer({ initial })),
        Layer.provideMerge(Wallets.all([Wallets.browser, CoinbaseWallet.wallets, SafeApp.wallets])),
        Layer.provideMerge(
          CoinbaseWallet.onPopup({ metadata: { name: "Test dapp" }, chains: [local] }),
        ),
        Layer.provideMerge(safe.layer),
        Layer.provide([coinbase.layer, KeyValueStore.layerMemory]),
      );

      yield* Effect.gen(function* () {
        const state = yield* Connection.reconnect;
        assert.deepStrictEqual(state, {
          _tag: "Connected",
          wallet: "safe",
          accounts: [safe.address],
          chainId: local.id,
          host: true,
        });
        const listed = yield* Wallets.get;
        assert.deepStrictEqual(
          listed.map(({ id, kind, host = false }) => [id, kind, host]),
          [
            ["io.metamask", "extension", false],
            ["com.coinbase.keys", "passkey", false],
            ["safe", undefined, true],
          ],
        );
        // each has its picture, as an address that an `<img>` shows with no request
        for (const { icon } of listed) assert.match(icon!, /^data:image\/svg\+xml,/);
        // no other wallet was asked anything
        assert.deepStrictEqual(metamask.provider.requests, []);
        assert.strictEqual(yield* coinbase.opened, 0);
        assert.strictEqual(yield* Signer.address, safe.address);

        // the user leaves the Safe for the passkey: the same program pays from the other account
        const [, passkey, around] = listed;
        yield* Connection.connect(passkey!);
        yield* coinbase.close;
        const paid = yield* Tx.send({ to: bob!, value: 1n });
        assert.strictEqual(paid.from, alice);

        // and comes back
        yield* Connection.connect(around!);
        const pending = yield* Tx.submit({ to: bob!, value: 0n });
        assert.strictEqual(pending.from, safe.address);
        const [receipt] = yield* Tx.wait(pending);
        assert.strictEqual(receipt!.status, "success");
        assert.strictEqual(yield* coinbase.opened, 2);
      }).pipe(quickly, Effect.provide(App));
    }),
  );
});
