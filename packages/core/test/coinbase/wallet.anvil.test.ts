import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { recoverMessageAddress } from "viem";
import { anvil as local, base } from "../../src/chains.ts";
import { CoinbaseWallet } from "../../src/coinbase.ts";
import { Address, Connection, Eip1193, type Hex, Signer, Tx, Wallets } from "../../src/index.ts";
import { Eth, Wallet } from "../../src/rpc.ts";
import { TestCoinbase } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { options, store } from "./app.ts";

/** The chain of the node, and another one. */
const chains = [local, base] as const;

/** The first two accounts of the node. */
const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** The app of the guide, over a wallet a test controls. */
const App = (
  coinbase: TestCoinbase.TestCoinbase,
  kept: Layer.Layer<KeyValueStore.KeyValueStore> = KeyValueStore.layerMemory,
  initial?: Connection.Reconnecting,
) =>
  Signer.connected().pipe(
    Layer.provideMerge(Connection.layer(initial && { initial })),
    Layer.provideMerge(Wallets.all(Wallets.browser, CoinbaseWallet.wallets)),
    Layer.provideMerge(CoinbaseWallet.onPopup({ ...options, chains })),
    Layer.provide([coinbase.layer, kept]),
  );

const connect = Effect.gen(function* () {
  const [wallet] = yield* Wallets.get;
  return yield* Connection.connect(wallet!);
});

anvil("CoinbaseWallet", (it) => {
  it.effect("connects, signs, sends, and follows a batch to its receipts", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const coinbase = yield* TestCoinbase.make({ accounts: [alice], chains });
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* connect, {
          status: "connected",
          wallet: "com.coinbase.keys",
          accounts: [alice],
          chainId: local.id,
        });

        const signature = yield* Signer.signMessage("hello");
        assert.strictEqual(
          Address.makeUnsafe(
            yield* Effect.promise(() => recoverMessageAddress({ message: "hello", signature })),
          ),
          alice,
        );

        const one = yield* Tx.send({ to: bob, value: 1n });
        assert.strictEqual(one.status, "success");

        // three calls: one signature, and a handle the node of the wallet is asked about
        const before = yield* Eth.getBalance(bob, "latest");
        const opened = yield* coinbase.opened;
        const pending = yield* Tx.submit([1n, 2n, 3n].map((value) => ({ to: bob, value })));
        assert.strictEqual(pending._tag, "Handle");
        const [receipt] = yield* Tx.wait(pending);
        assert.strictEqual(receipt?.status, "success");
        assert.strictEqual(yield* Eth.getBalance(bob, "latest"), before + 6n);
        assert.strictEqual(yield* coinbase.opened, opened + 1);
      }).pipe(Effect.provide(App(coinbase)));
    }),
  );

  it.effect("a reload connects again with no popup, and disconnecting ends it", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const kept = store();
      const coinbase = yield* TestCoinbase.make({ accounts: [alice], chains });
      const state = yield* connect.pipe(Effect.provide(App(coinbase, kept.layer)));
      const remembered = { ...state, status: "reconnecting" } as const;
      yield* Effect.gen(function* () {
        assert.strictEqual((yield* Connection.reconnect).status, "connected");
        assert.strictEqual(yield* coinbase.opened, 1);
        yield* Tx.send({ to: bob, value: 1n });
        assert.strictEqual(yield* coinbase.opened, 2);
        yield* Connection.disconnect;
        assert.strictEqual(kept.values.size, 0);
      }).pipe(Effect.provide(App(coinbase, kept.layer, remembered)));
      // what was dropped is not found by the next visit
      const after = yield* Connection.reconnect.pipe(
        Effect.provide(App(coinbase, kept.layer, remembered)),
      );
      assert.strictEqual(after.status, "disconnected");
    }),
  );

  it.effect("the wallet forgot the page: the app is disconnected", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const coinbase = yield* TestCoinbase.make({ accounts: [alice], chains });
      yield* Effect.gen(function* () {
        yield* connect;
        yield* coinbase.forget;
        const error = yield* Effect.flip(Signer.signMessage("hello"));
        assert.strictEqual(error._tag === "SignerError" && error.reason, "Unauthorized");
        assert.strictEqual((yield* Connection.get).status, "disconnected");
        assert.strictEqual((yield* connect).status, "connected");
      }).pipe(Effect.provide(App(coinbase)));
    }),
  );

  it.effect("what the person refuses, and what the browser blocks", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const coinbase = yield* TestCoinbase.make({
        accounts: [alice],
        chains,
        approve: ({ method }) => Effect.succeed(method !== "eth_sendTransaction"),
      });
      yield* Effect.gen(function* () {
        yield* connect;
        const pay = Tx.submit({ to: bob, value: 1n });
        assert.strictEqual((yield* Effect.flip(pay))._tag, "SignerRejected");
        yield* coinbase.block(true);
        const blocked = yield* Effect.flip(pay);
        assert.strictEqual(blocked._tag, "SignerError");
        assert.include(blocked.message, "blocked the popup");
        assert.strictEqual(yield* coinbase.opened, 2);
      }).pipe(Effect.provide(App(coinbase)));
    }),
  );

  it.effect("a window that closes before it answers: what the person approved is paid once", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const paid = Eth.getBalance(bob, "latest");

      /** Pays, in a window that closes while the wallet sends. */
      const leaving = (method: string, values: ReadonlyArray<bigint>) =>
        Effect.gen(function* () {
          const coinbase = yield* TestCoinbase.make({
            accounts: [alice],
            chains,
            silent: [method],
          });
          return yield* Effect.gen(function* () {
            yield* connect;
            const before = yield* paid;
            const paying = yield* Effect.forkChild(
              Effect.flip(Tx.submit(values.map((value) => ({ to: bob, value })))),
            );
            yield* coinbase.wallet.requests.pipe(
              Effect.repeat({ until: (all) => all.some((asked) => asked.method === method) }),
            );
            yield* coinbase.close;
            const error = yield* Fiber.join(paying);
            yield* coinbase.wallet.unlock;
            yield* paid.pipe(Effect.repeat({ until: (now) => now > before }));
            assert.strictEqual(yield* paid, before + 7n);
            const asked = yield* coinbase.wallet.requests;
            assert.lengthOf(
              asked.filter((request) => request.method === method),
              1,
            );
            if (error._tag !== "TxLost") return assert.fail(`${error._tag}: ${error.message}`);
            assert.strictEqual(error.reason, "unanswered");
            assert.include(error.message, "If you approved the payment, it may be on its way");
            if (error.pending !== undefined) {
              // the wallet knows the batch by the id of the app
              const [receipt] = yield* Tx.wait(error.pending);
              assert.strictEqual(receipt?.status, "success");
            }
            return error.pending?._tag;
          }).pipe(Effect.provide(App(coinbase)));
        });

      assert.isUndefined(yield* leaving("eth_sendTransaction", [7n]));
      assert.strictEqual(yield* leaving("wallet_sendCalls", [3n, 4n]), "Handle");
    }),
  );

  it.effect("what the wallet does not do has a name, and opens nothing", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const coinbase = yield* TestCoinbase.make({ accounts: [alice], chains });
      yield* Effect.gen(function* () {
        const { chainId } = yield* connect;
        const { submit } = yield* Signer.Sender;
        const call = { to: bob, data: "0x" as Hex.Hex, value: 1n };
        const sent = { atomic: true, from: alice, chainId } as const;
        const reasonOf = (request: Parameters<typeof submit>[0]) =>
          Effect.map(Effect.flip(submit(request)), (error) =>
            error._tag === "TxUnsupported" ? [error.reason, error.message] : [error._tag],
          );
        const creation = { to: undefined, data: "0x6000" as Hex.Hex, value: 0n };
        const [alone, why] = yield* reasonOf({ ...sent, calls: [creation] });
        assert.strictEqual(alone, "creation");
        assert.include(why!, "Deploy.deterministic");
        const [batched] = yield* reasonOf({ ...sent, calls: [call, creation] });
        assert.strictEqual(batched, "creation");
        const [reason, said] = yield* reasonOf({ ...sent, calls: [call], fields: { nonce: 4 } });
        assert.strictEqual(reason, "signing");
        assert.include(said!, "nonce");
        assert.strictEqual(yield* coinbase.opened, 1);
      }).pipe(Effect.provide(App(coinbase)));
    }),
  );

  it.effect("the provider alone: `wallet_connect`, and reads through the wallet's node", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const coinbase = yield* TestCoinbase.make({ accounts: [alice], chains });
      yield* Effect.gen(function* () {
        const provider = yield* CoinbaseWallet.provider;
        const through = Effect.provide(Eip1193.layer(provider));
        const { accounts } = yield* through(Wallet.connect({ version: "1", capabilities: {} }));
        assert.strictEqual(accounts[0]?.address, alice);
        const balance = yield* through(Eth.getBalance(alice, "latest"));
        assert.strictEqual(balance, yield* Eth.getBalance(alice, "latest"));
      }).pipe(Effect.provide(App(coinbase)));
    }),
  );
});
