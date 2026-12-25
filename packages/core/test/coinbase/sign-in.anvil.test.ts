/** Signing in with Coinbase Wallet, and what is given up at the signature. */
import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { anvil as local } from "../../src/chains.ts";
import { CoinbaseWallet } from "../../src/coinbase.ts";
import { Connection, Signer, Tx, Wallets } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Siwe } from "../../src/siwe.ts";
import { TestCoinbase } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { quickly } from "../tx/kit.ts";
import { options, until, watched } from "./app.ts";

const App = (coinbase: Pick<TestCoinbase.TestCoinbase, "layer">) =>
  Signer.connected().pipe(
    Layer.provideMerge(Connection.layer()),
    Layer.provideMerge(CoinbaseWallet.wallets),
    Layer.provideMerge(CoinbaseWallet.onPopup({ ...options, chains: [local] })),
    Layer.provide([coinbase.layer, KeyValueStore.layerMemory]),
  );

/** What the page writes, with a nonce of the server. */
const fields = Effect.map(Siwe.nonce, (nonce) => ({
  domain: "app.example.com",
  uri: "https://app.example.com",
  chainId: local.id,
  nonce,
  statement: "Sign in to the test dapp.",
}));

const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** Waits until the wallet shows the person a request for `method`. */
const shown = (coinbase: TestCoinbase.TestCoinbase, method: string) =>
  coinbase.wallet.requests.pipe(
    Effect.tap(Effect.sleep(1)),
    Effect.repeat({ until: (all) => all.some((request) => request.method === method) }),
  );

/** Asks the wallet that is connected, as a part of connecting it. */
const prompt = <A, E, R>(asks: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const [wallet] = yield* Wallets.get;
    const connection = yield* Connection.Connection;
    return yield* connection.prompt(wallet!, asks);
  });

anvil("A sign-in with Coinbase Wallet", (it) => {
  it.effect("is one popup, and the server takes what it gives", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const coinbase = yield* TestCoinbase.make({ accounts: [alice], chains: [local] });
      yield* Effect.gen(function* () {
        const [wallet] = yield* Wallets.get;
        const signed = yield* Siwe.connect(wallet!, yield* fields);
        assert.strictEqual(yield* coinbase.opened, 1);
        assert.strictEqual((yield* Connection.get)._tag, "Connected");
        assert.include(signed.message, "Sign in to the test dapp.");
        const expected = { domain: "app.example.com", chainId: local.id };
        assert.strictEqual((yield* Siwe.verify(signed, expected)).address, alice);

        // connected already, it is asked again: the sign-in is another one
        yield* coinbase.close;
        const again = yield* Siwe.connect(wallet!, yield* fields);
        assert.strictEqual(yield* coinbase.opened, 2);
        assert.strictEqual((yield* Siwe.verify(again, expected)).address, alice);
      }).pipe(Effect.provide(App(coinbase)));
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect("refused, connects nothing: it is one prompt for both", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const coinbase = yield* TestCoinbase.make({
        accounts: [alice],
        chains: [local],
        approve: ({ method }) => Effect.succeed(method !== "personal_sign"),
      });
      yield* Effect.gen(function* () {
        const [wallet] = yield* Wallets.get;
        const refused = yield* Effect.flip(Siwe.connect(wallet!, yield* fields));
        assert.strictEqual(refused._tag, "SignerRejected");
        assert.strictEqual((yield* Connection.get)._tag, "Disconnected");
        assert.strictEqual(yield* coinbase.opened, 1);
      }).pipe(Effect.provide(App(coinbase)));
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect(
    "a signature given up closes its popup: the account stays, and the next one opens",
    () =>
      Effect.gen(function* () {
        const { alice } = yield* users;
        const coinbase = watched(
          yield* TestCoinbase.make({
            accounts: [alice],
            chains: [local],
            silent: ["personal_sign"],
          }),
        );
        yield* Effect.gen(function* () {
          const [wallet] = yield* Wallets.get;
          yield* Connection.connect(wallet!);
          yield* coinbase.close;
          const signing = yield* Effect.forkChild(prompt(Signer.signMessage("hello")));
          yield* shown(coinbase, "personal_sign");
          assert.isFalse(coinbase.windows[1]!.closed);
          yield* Fiber.interrupt(signing);
          yield* until(() => coinbase.windows[1]!.closed);
          assert.strictEqual((yield* Connection.get)._tag, "Connected");

          yield* coinbase.wallet.unlock;
          const signature = yield* prompt(Signer.signMessage("hello"));
          assert.match(signature, /^0x[\da-f]{130}$/);
          assert.strictEqual(coinbase.windows.length, 3);
        }).pipe(Effect.provide(App(coinbase)));
      }),
  );

  it.effect("a transaction that waits in the same popup keeps it, and its hash", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const coinbase = watched(
        yield* TestCoinbase.make({
          accounts: [alice],
          chains: [local],
          silent: ["personal_sign", "eth_sendTransaction"],
        }),
      );
      yield* Effect.gen(function* () {
        const [wallet] = yield* Wallets.get;
        yield* Connection.connect(wallet!);
        yield* coinbase.close;
        const paying = yield* Effect.forkChild(Tx.send({ to: bob, value: 1n }));
        yield* shown(coinbase, "eth_sendTransaction");
        const signing = yield* Effect.forkChild(prompt(Signer.signMessage("hello")));
        yield* shown(coinbase, "personal_sign");
        yield* Fiber.interrupt(signing);
        yield* Effect.sleep(20);
        assert.deepStrictEqual(
          coinbase.windows.map(({ closed }) => closed),
          [true, false],
        );
        yield* coinbase.wallet.unlock;
        assert.strictEqual((yield* Fiber.join(paying)).status, "success");
      }).pipe(quickly, Effect.provide(App(coinbase)));
    }),
  );
});
