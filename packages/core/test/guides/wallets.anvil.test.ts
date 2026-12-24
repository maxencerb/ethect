import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream } from "effect";
import { recoverMessageAddress } from "viem";
import { type Address, Connection, Eip1193, Hex, Wallets } from "../../src/index.ts";
import { Eth, Wallet } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { asked, eventually, reasonOf, user } from "./ethect.ts";

// The guide `guides/wallets`, run as the page has it. Only the provider differs: here it is the
// one of a `TestWallet` over the anvil of the harness, in place of `window.ethereum`.

const ANVIL = 31337;

// --- `sign-in.ts` ------------------------------------------------------------------------------

const optimism = {
  chainId: 10,
  chainName: "OP Mainnet",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: ["https://mainnet.optimism.io"],
};

const signIn = (provider: Eip1193.Provider) =>
  Effect.gen(function* () {
    const [account] = yield* Wallet.requestAccounts(); // the wallet prompts
    if (account === undefined) return undefined;
    if ((yield* Eth.chainId()) !== optimism.chainId) {
      yield* Wallet.switchEthereumChain({ chainId: optimism.chainId }).pipe(
        // the wallet does not know the chain: offer it, then switch
        Effect.catchReason("RpcError", "UnrecognizedChain", () =>
          Effect.andThen(
            Wallet.addEthereumChain(optimism),
            Wallet.switchEthereumChain({ chainId: optimism.chainId }),
          ),
        ),
      );
    }
    // the message as bytes, then the account
    const signature = yield* Wallet.personalSign(Hex.fromUtf8("Sign in to Example"), account);
    return { account, signature };
  }).pipe(
    // the user closed a prompt: that is an answer, not a failure of the program
    Effect.catchReason("RpcError", "UserRejectedRequest", () => Effect.succeed(undefined)),
    Effect.provide(Eip1193.layer(provider)),
  );

// --- following the wallet ----------------------------------------------------------------------

const followWallet = (
  provider: Eip1193.Provider,
  log: (change: { account?: Address.Address | undefined; chainId?: number }) => void,
) =>
  Stream.merge(
    Stream.map(Eip1193.accountsChanged(provider), ([account]) => ({ account })),
    Stream.map(Eip1193.chainChanged(provider), (chainId) => ({ chainId })),
  ).pipe(Stream.runForEach((change) => Effect.sync(() => log(change))));

// --- the provider of a wallet connected through `Connection` -------------------------------------

/** `addUsdc`. The page writes USDC as a constant: here it is given. */
const addUsdc = (USDC: Address.Address) =>
  Effect.gen(function* () {
    const { provider } = yield* Connection.session;
    const usdc = {
      type: "ERC20",
      options: { address: USDC, symbol: "USDC", decimals: 6 },
    } as const;
    return yield* Wallet.watchAsset(usdc).pipe(Effect.provide(Eip1193.layer(provider)));
  });

/** The events a provider is listened to for, and how many listeners each has. */
const listening = (wallet: TestWallet.TestWallet) =>
  Effect.forEach(
    ["accountsChanged", "chainChanged", "connect", "disconnect"],
    wallet.listenerCount,
  );

const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

anvil("guide: talk to a wallet directly", (it) => {
  it.effect("sign-in.ts: accounts, a chain the wallet is offered, and a signature", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const asking = user();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: false,
        approve: asking.approve,
      });
      const signedIn = yield* signIn(wallet.provider);
      assert.strictEqual(signedIn?.account, alice);
      const signer = yield* Effect.promise(() =>
        recoverMessageAddress({ message: "Sign in to Example", signature: signedIn!.signature }),
      );
      assert.strictEqual(signer.toLowerCase(), alice);
      // One function is one request, in the order of the program.
      assert.deepStrictEqual(yield* asked(wallet), [
        "eth_requestAccounts",
        "eth_chainId",
        "wallet_switchEthereumChain",
        "wallet_addEthereumChain",
        "wallet_switchEthereumChain",
        "personal_sign",
      ]);
      // A chain the wallet does not know is refused without a prompt.
      assert.deepStrictEqual(asking.prompts, [
        "eth_requestAccounts",
        "wallet_addEthereumChain",
        "wallet_switchEthereumChain",
        "personal_sign",
      ]);
      // The chain id is a number in the program, and hex on the wire.
      const requests = yield* wallet.requests;
      assert.deepStrictEqual(requests[2]?.params, [{ chainId: "0xa" }]);
      assert.strictEqual(
        yield* Eth.chainId().pipe(Effect.provide(Eip1193.layer(wallet.provider))),
        10,
      );
      // Nothing is kept between two calls: no listener is left on the provider.
      assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0, 0]);
    }),
  );

  it.effect("sign-in.ts: a wallet already on the chain is not asked to switch", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], chains: [10] });
      assert.strictEqual((yield* signIn(wallet.provider))?.account, alice);
      assert.deepStrictEqual(yield* asked(wallet), [
        "eth_requestAccounts",
        "eth_chainId",
        "personal_sign",
      ]);
    }),
  );

  it.effect("sign-in.ts: a prompt the user closes is an answer, whichever prompt it is", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      for (const refused of [
        "eth_requestAccounts",
        "wallet_addEthereumChain",
        "wallet_switchEthereumChain",
        "personal_sign",
      ]) {
        const wallet = yield* TestWallet.make({
          accounts: [alice],
          permitted: false,
          approve: user(refused).approve,
        });
        assert.isUndefined(yield* signIn(wallet.provider), refused);
      }
    }),
  );

  it.effect("following the wallet: changes only, heard from when the stream starts to run", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const changes: Array<object> = [];
      // A change made before the stream runs is not heard.
      yield* wallet.setChain(1);
      const following = yield* Effect.forkChild(
        followWallet(wallet.provider, (change) => changes.push(change)),
      );
      yield* eventually(() => Effect.runSync(listening(wallet)).slice(0, 2).join() === "1,1");
      assert.deepStrictEqual(changes, []);
      yield* wallet.setAccounts([bob]);
      yield* wallet.setChain(10);
      yield* wallet.setAccounts([]);
      yield* eventually(() => changes.length === 3);
      assert.deepStrictEqual(changes, [{ account: bob }, { chainId: 10 }, { account: undefined }]);
      // The starting state is read: the streams do not give it.
      const App = Eip1193.layer(wallet.provider);
      assert.deepStrictEqual(yield* Eth.accounts().pipe(Effect.provide(App)), []);
      assert.strictEqual(yield* Eth.chainId().pipe(Effect.provide(App)), 10);
      // The listeners go when the stream ends.
      yield* Fiber.interrupt(following);
      assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0, 0]);
    }),
  );

  it.effect("what the layers above do: a hash and not a receipt, a batch and its status", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const App = Eip1193.layer(wallet.provider);
      yield* Chain.automine(false);
      // `Eth.sendTransaction`: a hash as soon as the wallet sent it, in no block yet.
      const hash = yield* Eth.sendTransaction({ from: alice, to: bob, value: 1n }).pipe(
        Effect.provide(App),
      );
      assert.isNull(yield* Eth.getTransactionReceipt(hash));
      yield* Chain.mine();
      assert.strictEqual((yield* Chain.mined(hash)).status, "success");

      // `Wallet.sendCalls`: an id, then `getCallsStatus` until the batch is included.
      const { id } = yield* Wallet.sendCalls({
        version: "2.0.0",
        chainId: ANVIL,
        atomicRequired: true,
        calls: [
          { to: bob, value: 1n },
          { to: bob, value: 2n },
        ],
      }).pipe(Effect.provide(App));
      assert.strictEqual((yield* Wallet.getCallsStatus(id).pipe(Effect.provide(App))).status, 100);
      yield* Chain.mine();
      assert.strictEqual((yield* Wallet.getCallsStatus(id).pipe(Effect.provide(App))).status, 200);
    }),
  );

  it.effect("the provider of a wallet connected through Connection, asked directly", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      yield* Effect.gen(function* () {
        // With no wallet connected there is no provider to ask.
        assert.strictEqual(yield* reasonOf(addUsdc(bob)), "Disconnected");
        yield* Connection.connect(wallet.wallet);
        // `Connection.get` asks the wallet nothing.
        const before = yield* asked(wallet);
        assert.strictEqual((yield* Connection.get).status, "connected");
        assert.deepStrictEqual(yield* asked(wallet), before);
        // The wallet gets the request. This one passes it to its node, which does not know it.
        assert.strictEqual(yield* reasonOf(addUsdc(bob)), "MethodNotFound");
        const last = (yield* wallet.requests).at(-1);
        assert.strictEqual(last?.method, "wallet_watchAsset");
        // Its params go by name, with the address as the wire has it: checksummed.
        assert.strictEqual(
          JSON.stringify(last?.params).toLowerCase(),
          JSON.stringify({
            type: "ERC20",
            options: { address: bob, symbol: "USDC", decimals: 6 },
          }).toLowerCase(),
        );
      }).pipe(
        Effect.provide(Connection.layer().pipe(Layer.provideMerge(Wallets.of([wallet.wallet])))),
      );
    }),
  );

  it.effect("what a wallet refuses: each code is a reason to catch", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        approve: ({ method }) => Effect.succeed(method !== "personal_sign"),
      });
      const over = Effect.provide(Eip1193.layer(wallet.provider));
      const message = Hex.fromUtf8("Sign in to Example");
      assert.deepStrictEqual(
        yield* Effect.all([
          reasonOf(Wallet.personalSign(message, alice)).pipe(over), // 4001
          reasonOf(Wallet.personalSign(message, bob)).pipe(over), // 4100
          reasonOf(Eth.subscribe.newHeads().pipe(Stream.runDrain)).pipe(over), // 4200
          reasonOf(Wallet.switchEthereumChain({ chainId: 10 })).pipe(over), // 4902
          reasonOf(Wallet.getPermissions()).pipe(over), // -32601, from the node behind the wallet
        ]),
        [
          "UserRejectedRequest",
          "Unauthorized",
          "UnsupportedMethod",
          "UnrecognizedChain",
          "MethodNotFound",
        ],
      );
      // 4900: the wallet reaches no chain.
      yield* wallet.disconnect;
      assert.strictEqual(yield* reasonOf(Eth.chainId()).pipe(over), "Disconnected");
    }),
  );
});
