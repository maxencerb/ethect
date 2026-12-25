import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { recoverMessageAddress } from "viem";
import { anvil as local, base } from "../../src/chains.ts";
import { CoinbaseWallet } from "../../src/coinbase.ts";
import {
  Address,
  Chain,
  Connection,
  Eip1193,
  type Hex,
  Signer,
  Transport,
  Tx,
  Wallets,
} from "../../src/index.ts";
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
    Layer.provideMerge(Wallets.all([Wallets.browser, CoinbaseWallet.wallets])),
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
          _tag: "Connected",
          wallet: CoinbaseWallet.id,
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
        yield* coinbase.close;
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
      const remembered = { ...state, _tag: "Reconnecting" } as const;
      yield* Effect.gen(function* () {
        assert.strictEqual((yield* Connection.reconnect)._tag, "Connected");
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
      assert.strictEqual(after._tag, "Disconnected");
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
        assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "Unauthorized");
        assert.strictEqual((yield* Connection.get)._tag, "Disconnected");
        assert.strictEqual((yield* connect)._tag, "Connected");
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
        yield* coinbase.close;
        const pay = Tx.submit({ to: bob, value: 1n });
        assert.strictEqual((yield* Effect.flip(pay))._tag, "SignerRejected");
        yield* coinbase.close;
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
            assert.strictEqual(error.reason._tag, "Unanswered");
            assert.include(
              error.cause?.message,
              "If you approved the payment, it may be on its way",
            );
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
            error._tag === "TxUnsupported" ? [error.reason._tag, error.message] : [error._tag],
          );
        const creation = { to: undefined, data: "0x6000" as Hex.Hex, value: 0n };
        const [alone, why] = yield* reasonOf({ ...sent, calls: [creation] });
        assert.strictEqual(alone, "Creation");
        assert.include(why!, "Deploy.deterministic");
        const [batched] = yield* reasonOf({ ...sent, calls: [call, creation] });
        assert.strictEqual(batched, "Creation");
        const [reason, said] = yield* reasonOf({ ...sent, calls: [call], fields: { nonce: 4 } });
        assert.strictEqual(reason, "Signing");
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

  it.effect("a read is on the chain the page is on, wherever the last popup was", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const coinbase = yield* TestCoinbase.make({ accounts: [alice], chains });
      yield* Effect.gen(function* () {
        const provider = yield* CoinbaseWallet.provider;
        const through = Effect.provide(Eip1193.bare(provider));
        const balance = Eth.getBalance(alice, "latest");
        yield* through(Wallet.connect({ version: "1", capabilities: {} }));

        // no popup since the switch: the node of the test is not the one of Base
        yield* through(Wallet.switchEthereumChain({ chainId: base.id }));
        assert.propertyVal(yield* Effect.flip(through(balance)), "code", 4901);
        yield* through(Wallet.switchEthereumChain({ chainId: local.id }));
        assert.strictEqual(yield* through(balance), yield* balance);

        // the last popup was on Base, and the page is back on the chain of the node
        yield* through(Wallet.switchEthereumChain({ chainId: base.id }));
        yield* through(Wallet.personalSign("0x01", alice));
        yield* through(Wallet.switchEthereumChain({ chainId: local.id }));
        assert.strictEqual(yield* through(balance), yield* balance);
      }).pipe(
        Effect.provide(
          CoinbaseWallet.onPopup({ ...options, chains }).pipe(
            Layer.provide([coinbase.layer, KeyValueStore.layerMemory]),
          ),
        ),
      );
    }),
  );

  it.effect("the nodes the wallet names are the URLs of its chains", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const at = (id: number, ...http: ReadonlyArray<string>) =>
        Chain.make({ ...local, id, rpc: { http } });
      const own = "https://node.example.com/v1?name=one";
      const shared = "https://shared.example.com";
      const chains = [at(31337, own, shared), at(5, shared), at(6, shared), at(7)] as const;
      const coinbase = yield* TestCoinbase.make({ accounts: [alice], chains });
      const kept = store();
      yield* Effect.gen(function* () {
        const provider = yield* CoinbaseWallet.provider;
        const through = Effect.provide(Eip1193.bare(provider));
        yield* through(Wallet.connect({ version: "1", capabilities: {} }));
        const session = JSON.parse([...kept.values.values()][0]!);
        assert.deepStrictEqual(session.chains, [
          { id: 5, url: shared },
          { id: 6, url: shared },
          { id: 31337, url: own },
        ]);
        const balance = Eth.getBalance(alice, "latest");
        assert.strictEqual(yield* through(balance), yield* balance);
        // the one that two chains share answers for the chain the page is on
        const answered = Effect.provide(
          Eth.chainId(),
          Transport.layer(local.pipe(Transport.http(shared))).pipe(Layer.provide(coinbase.layer)),
        );
        assert.strictEqual(yield* answered, 5);
        yield* through(Wallet.switchEthereumChain({ chainId: 6 }));
        yield* through(Wallet.personalSign("0x01", alice));
        assert.strictEqual(yield* answered, 6);
        yield* through(Wallet.switchEthereumChain({ chainId: 7 }));
        const { message } = yield* Effect.flip(through(balance));
        assert.include(message, "named no node for the chain 7");
      }).pipe(
        Effect.provide(
          CoinbaseWallet.onPopup({ ...options, chains }).pipe(
            Layer.provide([coinbase.layer, kept.layer]),
          ),
        ),
      );
    }),
  );
});
