import { assert, it } from "@effect/vitest";
import { Data, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { base, mainnet } from "../../src/chains.ts";
import {
  type Address,
  Block,
  Call,
  type Eip1193,
  Erc20,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { type AnvilNode, TestWallet } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { deploy } from "../harness/deploy.ts";
import * as Leased from "../harness/leased.ts";
import { alone } from "../harness/transports.ts";
import { Alice } from "../signer/local/kit.ts";
import { sendNow } from "../tx/kit.ts";

// The program of `guides/multi-chain`, run as the page has it. Only the nodes, the token and
// the wallet differ: two anvils stand for mainnet and Base, each with the fixture token, and
// the wallet is a `TestWallet` over both.

/** Where the token is on each chain. */
interface Tokens {
  readonly mainnet: Address.Address;
  readonly base: Address.Address;
}

/**
 * The program of the page: a balance on each chain, and a send on one. The page writes the
 * two addresses and the recipient as constants: here they are what the anvils were given.
 */
const program = (usdc: Tokens, TO: Address.Address) => {
  // A token has one address per chain.
  const USDC_MAINNET = usdc.mainnet;
  const USDC_BASE = usdc.base;
  return Effect.gen(function* () {
    const me = yield* Signer.address;
    // A balance on each chain: each read says which chain it is on.
    const balances = yield* Effect.all(
      {
        mainnet: Erc20(USDC_MAINNET).balanceOf(me).pipe(Transport.on(mainnet)),
        base: Erc20(USDC_BASE).balanceOf(me).pipe(Transport.on(base)),
      },
      { concurrency: "unbounded" },
    );
    // A send on one: a transaction for Base, whatever chain the wallet is on.
    const receipt = yield* Erc20(USDC_BASE)
      .transfer(TO, 1_000_000n)
      .pipe(Tx.send, Transport.on(base));
    return { ...balances, receipt };
  });
};

// `only-on.ts`: a contract carries no chain, so a program that must be on one checks it.

class WrongChain extends Data.TaggedError("WrongChain")<{ expected: number; actual: number }> {}

/** Fails unless the node this runs on is on `expected`. Put it first in the program. */
const onlyOn = (expected: number) =>
  Effect.flatMap(Call.chainId, (actual) =>
    actual === expected ? Effect.void : Effect.fail(new WrongChain({ expected, actual })),
  );

/** A node over HTTP that writes down the method of each request it is sent. */
const counted = (url: string, methods: Array<string>) =>
  Transport.fromLayer(
    Layer.effect(Transport.Transport)(
      Transport.Transport.use((inner) =>
        Effect.succeed(
          Transport.Transport.of({
            request: (method, params) =>
              Effect.suspend(() => {
                methods.push(method);
                return inner.request(method, params);
              }),
          }),
        ),
      ),
    ).pipe(Layer.provide(alone(Transport.http(url)))),
  );

const Chains = (urls: { readonly mainnet: string; readonly base: string }) =>
  Transport.chains([
    mainnet.pipe(Transport.http(urls.mainnet)),
    base.pipe(Transport.http(urls.base)),
  ]).pipe(Layer.provide(FetchHttpClient.layer));

/** The layers of the page: one node per chain, and the wallet that signs. */
const App = (
  urls: { readonly mainnet: string; readonly base: string },
  provider: Eip1193.Provider,
  options?: { readonly onWrongChain: "switch" | "fail" },
) => Layer.merge(Chains(urls), Signer.wallet(provider, options));

/** Over HTTP the blocks are polled: a test does not wait for the pace of a chain. */
const quickly = Effect.provideService(Block.Interval, "10 millis");

/**
 * Two anvils, one that says it is mainnet and one that says it is Base, each with the token
 * and some of it for the first account: 5 units on mainnet, 7 on Base.
 */
const setup = Effect.gen(function* () {
  const [one, two] = yield* Effect.all(
    [Leased.make({ args: ["--chain-id", "1"] }), Leased.make({ args: ["--chain-id", "8453"] })],
    { concurrency: "unbounded" },
  );
  // the transport of each node, and the reader that batches, as a transport's layer gives it
  const over = (node: AnvilNode.AnvilNode["Service"]) =>
    Layer.build(
      Layer.merge(alone(Transport.http(node.httpUrl)), Call.batching()).pipe(
        Layer.provide(FetchHttpClient.layer),
      ),
    );
  const transports = { mainnet: yield* over(one), base: yield* over(two) };
  const stage = (held: bigint) =>
    Effect.gen(function* () {
      const [alice, bob] = yield* Eth.accounts();
      const token = yield* deploy(TokenCode);
      yield* sendNow(alice!, Token(token).mint(alice!, held));
      return { alice: alice!, bob: bob!, token };
    });
  const onMainnet = yield* stage(5_000_000n).pipe(Effect.provide(transports.mainnet));
  const onBase = yield* stage(7_000_000n).pipe(Effect.provide(transports.base));
  return {
    urls: { mainnet: one.httpUrl, base: two.httpUrl },
    transports,
    usdc: { mainnet: onMainnet.token, base: onBase.token },
    alice: onBase.alice,
    bob: onBase.bob,
  };
});

const live = <A, E>(name: string, test: Effect.Effect<A, E, import("effect").Scope.Scope>) =>
  it.live(name, () => test.pipe(Effect.scoped, quickly));

live(
  "guides/multi-chain: a balance on each chain and a send on one, with a wallet that switches",
  Effect.gen(function* () {
    const { urls, transports, usdc, alice, bob } = yield* setup;
    // The wallet knows both chains, and is on mainnet. It sends to the anvil of the chain it is on.
    const wallet = yield* TestWallet.onChains({ accounts: [alice], chains: [1, 8453] }).pipe(
      Effect.provide(yield* Layer.build(Chains(urls))),
    );
    const { receipt, ...held } = yield* program(usdc, bob).pipe(
      Effect.provide(App(urls, wallet.provider)),
    );
    assert.deepStrictEqual(held, { mainnet: 5_000_000n, base: 7_000_000n });
    assert.strictEqual(receipt.status, "success");
    // the transfer is on Base, and nothing was sent on mainnet
    const balanceOf = (token: Address.Address) => Erc20(token).balanceOf(bob);
    assert.strictEqual(
      yield* balanceOf(usdc.base).pipe(Effect.provide(transports.base)),
      1_000_000n,
    );
    assert.strictEqual(yield* balanceOf(usdc.mainnet).pipe(Effect.provide(transports.mainnet)), 0n);
    // the wallet was on mainnet: it was asked to switch before it signed
    const requests = (yield* wallet.requests).map((request) => request.method);
    assert.include(requests, "wallet_switchEthereumChain");
    assert.isBelow(
      requests.indexOf("wallet_switchEthereumChain"),
      requests.indexOf("eth_sendTransaction"),
    );
    // Transport.chainId is the id of the chain the transport was given for
    assert.strictEqual(
      yield* Transport.chainId.pipe(Transport.on(base), Effect.provide(App(urls, wallet.provider))),
      8453,
    );
  }),
);

live(
  'guides/multi-chain: with onWrongChain: "fail", a wallet on another chain is not asked to switch',
  Effect.gen(function* () {
    const { urls, transports, usdc, alice, bob } = yield* setup;
    const wallet = yield* TestWallet.make({ accounts: [alice], chains: [1, 8453] }).pipe(
      Effect.provide(transports.base),
    );
    const error = yield* program(usdc, bob).pipe(
      Effect.provide(App(urls, wallet.provider, { onWrongChain: "fail" })),
      Effect.flip,
    );
    assert.strictEqual(error._tag, "SignerError");
    assert.strictEqual((error as Signer.Error).reason._tag, "ChainMismatch");
    const requests = (yield* wallet.requests).map((request) => request.method);
    assert.notInclude(requests, "wallet_switchEthereumChain");
    assert.notInclude(requests, "eth_sendTransaction");

    // the function of the page: the same refusal, as a message to show
    const Strict = Signer.wallet(wallet.provider, { onWrongChain: "fail" });
    const send = (call: Call.Call<unknown, unknown>) =>
      Tx.send(call).pipe(
        Effect.catchIf(
          (error) => error._tag === "SignerError" && error.reason._tag === "ChainMismatch",
          () => Effect.succeed("Switch your wallet to Base" as const),
        ),
        Transport.on(8453),
        Effect.provide(Strict),
      );
    assert.strictEqual(
      yield* send(Erc20(usdc.base).transfer(bob, 1n)).pipe(
        Effect.provide(App(urls, wallet.provider)),
      ),
      "Switch your wallet to Base",
    );

    // the user switches in the wallet: the same send goes through
    yield* wallet.setChain(8453);
    const { receipt } = yield* program(usdc, bob).pipe(
      Effect.provide(App(urls, wallet.provider, { onWrongChain: "fail" })),
    );
    assert.strictEqual(receipt.status, "success");
  }),
);

live(
  "guides/multi-chain: a chain the app has no node for is UnknownChain, and a key signs on every chain",
  Effect.gen(function* () {
    const { urls, transports, usdc, bob } = yield* setup;
    const Chains = Transport.chains([
      mainnet.pipe(Transport.http(urls.mainnet)),
      base.pipe(Transport.http(urls.base)),
    ]).pipe(Layer.provide(FetchHttpClient.layer));

    /** The height of the chain a wallet is on, or a message where the app has no node. */
    const heightOf = (chainId: number) =>
      Eth.blockNumber().pipe(
        Transport.on(chainId),
        Effect.map((height) => `block ${height}`),
        Effect.catchTag("TransportUnknownChain", (error) => Effect.succeed(error.message)),
      );
    assert.match(yield* heightOf(8453).pipe(Effect.provide(Chains)), /^block \d+$/);
    assert.strictEqual(
      yield* heightOf(10).pipe(Effect.provide(Chains)),
      "No transport was given for chain 10: Transport.chains has Ethereum (chain 1), Base (chain 8453)",
    );

    // In a script: one key signs for the chain of each part of the program.
    const Script = Layer.merge(Chains, Alice);
    const pay = (token: Address.Address) => Erc20(token).transfer(bob, 1n).pipe(Tx.send);
    const [onMainnet, onBase] = yield* Effect.all(
      [pay(usdc.mainnet).pipe(Transport.on(1)), pay(usdc.base).pipe(Transport.on(8453))],
      { concurrency: "unbounded" },
    ).pipe(Effect.provide(Script));
    // A transaction as the node has it: its nonce, and the chain it was signed for.
    const sent = (hash: `0x${string}`) =>
      Effect.map(
        Eth.getTransactionByHash(hash),
        (transaction) => transaction as unknown as { nonce: number; chainId: number },
      );
    const one = yield* sent(onMainnet.transactionHash).pipe(Effect.provide(transports.mainnet));
    const two = yield* sent(onBase.transactionHash).pipe(Effect.provide(transports.base));
    // a counter per chain: the same nonce on both, and each transaction is for its chain
    assert.deepStrictEqual([one.nonce, two.nonce], [2, 2]);
    assert.deepStrictEqual([one.chainId, two.chainId], [1, 8453]);
  }),
);

live(
  "guides/multi-chain: a contract carries no chain, and a program checks the one it is on",
  Effect.gen(function* () {
    const { urls, usdc, alice } = yield* setup;
    const balance = Erc20(usdc.base).balanceOf(alice);

    // An app on one chain: its node is asked its chain with the first request.
    const sent: Array<string> = [];
    const outcome = yield* Effect.gen(function* () {
      // the node is the one of Base: the check passes, and the read is the one of Base
      yield* onlyOn(8453);
      const held = yield* balance;
      // the same program, expected on mainnet: it stops before it reads
      const refused = yield* onlyOn(1).pipe(Effect.andThen(balance), Effect.flip);
      return { held, refused };
    }).pipe(
      Effect.provide(Transport.layer(base.pipe(counted(urls.base, sent)))),
      Effect.provide(FetchHttpClient.layer),
    );
    assert.strictEqual(outcome.held, 7_000_000n);
    assert.deepStrictEqual(outcome.refused, new WrongChain({ expected: 1, actual: 8453 }));
    // the node was asked its chain once, with the read: neither check asked anything
    assert.deepStrictEqual(sent, ["eth_chainId", "eth_call"]);

    // Under `Transport.on`, the chain is the one of the entry, once its node was checked.
    const onBase: Array<string> = [];
    const Chains = Transport.chains([base.pipe(counted(urls.base, onBase))]).pipe(
      Layer.provide(FetchHttpClient.layer),
    );
    yield* Effect.gen(function* () {
      yield* onlyOn(8453).pipe(Transport.on(8453));
      const refused = yield* onlyOn(1).pipe(Transport.on(8453), Effect.flip);
      assert.deepStrictEqual(refused, new WrongChain({ expected: 1, actual: 8453 }));
      assert.deepStrictEqual(onBase, ["eth_chainId"]);
    }).pipe(Effect.provide(Chains));

    // A node given for a chain it is not on gives no answer: what it said is not passed on.
    const wrong: Array<string> = [];
    const Wrong = Transport.chains([base.pipe(counted(urls.mainnet, wrong))]).pipe(
      Layer.provide(FetchHttpClient.layer),
    );
    const error = yield* balance.pipe(Transport.on(8453), Effect.provide(Wrong), Effect.flip);
    assert.strictEqual(error._tag, "TransportError");
    assert.include(error.message, "given for Base (chain 8453) is on chain 1");
    assert.deepStrictEqual(wrong, ["eth_chainId", "eth_call"]);
  }),
);
