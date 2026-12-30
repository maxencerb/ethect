import { assert, it } from "@effect/vitest";
import { Data, Effect, Layer, type Scope } from "effect";
import { FetchHttpClient } from "effect/http";
import { base, mainnet } from "../../src/chains.ts";
import {
  Address,
  Block,
  Call,
  type Eip1193,
  Erc20,
  Signer,
  Transport,
  type Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { type AnvilNode, TestWallet } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { deploy } from "../harness/deploy.ts";
import * as Leased from "../harness/leased.ts";
import { programs } from "../harness/page.ts";
import { alone } from "../harness/transports.ts";
import { Alice } from "../signer/local/kit.ts";
import { sendNow } from "../tx/kit.ts";

// The files of `guides/multi-chain`, taken from the page. Two anvils stand for mainnet and Base, each
// with a token at the address of USDC there, and the wallet is a `TestWallet` over both.

type Network = "ethereum" | "base";
type On<A, R = never> = Effect.Effect<A, Tx.Failure<never>, Transport.Chains | R>;

interface Guide {
  readonly balance: (network: Network, owner: Address.Address) => On<bigint>;
  readonly pay: (
    network: Network,
    to: Address.Address,
    typed: string,
  ) => On<string, Signer.Signer | Signer.Sender>;
  readonly payOnBase: (wallet: Eip1193.Provider, to: Address.Address) => On<string>;
  readonly height: (chainId: number) => On<bigint | string>;
}

const guide = programs<Guide>("guides/multi-chain", [
  "networks.ts",
  "balance.ts",
  "pay.ts",
  "strict.ts",
  "height.ts",
]);

/** The addresses of USDC on each chain, as the page has them. */
const USDC = {
  ethereum: Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"),
  base: Address.makeUnsafe("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"),
};

/** The fixture token counts in 18 decimals. */
const UNIT = 10n ** 18n;

// The program of `reference/contract`: a contract carries no chain, so a program that must be on one
// checks it.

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
    ).pipe(Layer.provide(alone(Transport.http(url))), Layer.provide(FetchHttpClient.layer)),
  );

const Chains = (urls: Record<Network, string>) =>
  Transport.chains([
    mainnet.pipe(Transport.http(urls.ethereum)),
    base.pipe(Transport.http(urls.base)),
  ]).pipe(Layer.provide(FetchHttpClient.layer));

/** Over HTTP the blocks are polled: a test does not wait for the pace of a chain. */
const quickly = Effect.provideService(Block.Interval, "10 millis");

/**
 * Two anvils, one that says it is mainnet and one that says it is Base, each with the token at the
 * address of USDC there, and some of it for the first account: 5 on mainnet, 7 on Base.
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
  const transports = { ethereum: yield* over(one), base: yield* over(two) };
  const stage = (network: Network, held: bigint) =>
    Effect.gen(function* () {
      const [alice, bob] = yield* Eth.accounts();
      yield* Anvil.setCode(USDC[network], yield* Eth.getCode(yield* deploy(TokenCode)));
      yield* sendNow(alice!, Token(USDC[network]).mint(alice!, held));
      return { alice: alice!, bob: bob! };
    }).pipe(Effect.provide(transports[network]));
  yield* stage("ethereum", 5n * UNIT);
  const { alice, bob } = yield* stage("base", 7n * UNIT);
  /** What the one who is paid holds on each chain, and what the payer sent there. */
  const seen = (network: Network) =>
    Effect.all({
      held: Erc20(USDC[network]).balanceOf(bob),
      sent: Eth.getTransactionCount(alice, "pending"),
    }).pipe(Effect.provide(transports[network]));
  return {
    urls: { ethereum: one.httpUrl, base: two.httpUrl },
    transports,
    before: { ethereum: yield* seen("ethereum"), base: yield* seen("base") },
    after: Effect.all({ ethereum: seen("ethereum"), base: seen("base") }),
    alice,
    bob,
  };
});

const live = <A, E>(name: string, test: Effect.Effect<A, E, Scope.Scope>) =>
  it.live(name, () => test.pipe(Effect.scoped, quickly));

live(
  "guides/multi-chain: a balance on each chain and a send on one, with a wallet that switches",
  Effect.gen(function* () {
    const { balance, pay } = yield* guide;
    const { urls, before, after, alice, bob } = yield* setup;
    const Nodes = Chains(urls);
    // The wallet knows both chains, and is on mainnet. It sends to the anvil of the chain it is on.
    const wallet = yield* TestWallet.onChains({
      accounts: [alice],
      permitted: true,
      chains: [1, 8453],
    }).pipe(Effect.provide(yield* Layer.build(Nodes)));
    const held = yield* Effect.all(
      { ethereum: balance("ethereum", alice), base: balance("base", alice) },
      { concurrency: "unbounded" },
    ).pipe(Effect.provide(Nodes));
    assert.deepStrictEqual(held, { ethereum: 5n * UNIT, base: 7n * UNIT });

    const line = yield* pay("base", bob, "1.5").pipe(
      Effect.provide(Layer.merge(Nodes, Signer.wallet(wallet.provider))),
    );
    assert.match(line, /^Base: 0x[0-9a-f]{64}$/);
    // the transfer is on Base, and nothing was sent on mainnet
    assert.deepStrictEqual(yield* after, {
      ethereum: before.ethereum,
      base: { held: (3n * UNIT) / 2n, sent: before.base.sent + 1 },
    });
    // the wallet was on mainnet: it was asked to switch before it signed
    const requests = (yield* wallet.requests).map((request) => request.method);
    assert.include(requests, "wallet_switchEthereumChain");
    assert.isBelow(
      requests.indexOf("wallet_switchEthereumChain"),
      requests.indexOf("eth_sendTransaction"),
    );
  }),
);

live(
  "guides/multi-chain: strict.ts leaves a wallet where it is, and says so",
  Effect.gen(function* () {
    const { payOnBase } = yield* guide;
    const { urls, before, after, alice, bob } = yield* setup;
    const Nodes = Chains(urls);
    const wallet = yield* TestWallet.onChains({
      accounts: [alice],
      permitted: true,
      chains: [1, 8453],
    }).pipe(Effect.provide(yield* Layer.build(Nodes)));
    const paying = payOnBase(wallet.provider, bob).pipe(Effect.provide(Nodes));
    assert.strictEqual(yield* paying, "Switch your wallet to Base");
    const requests = (yield* wallet.requests).map((request) => request.method);
    assert.notInclude(requests, "wallet_switchEthereumChain");
    assert.notInclude(requests, "eth_sendTransaction");
    assert.deepStrictEqual(yield* after, { ethereum: before.ethereum, base: before.base });

    // the user switches in the wallet: the same payment goes through
    yield* wallet.setChain(8453);
    assert.match(yield* paying, /^Base: 0x/);
    assert.strictEqual((yield* after).base.held, (3n * UNIT) / 2n);
  }),
);

live(
  "guides/multi-chain: two URLs that were swapped read nothing and send nothing",
  Effect.gen(function* () {
    const { balance, pay } = yield* guide;
    const { urls, before, after, alice, bob } = yield* setup;
    const Script = Layer.merge(Chains({ ethereum: urls.base, base: urls.ethereum }), Alice);
    const failures = yield* Effect.all([
      Effect.flip(balance("ethereum", alice)),
      Effect.flip(pay("base", bob, "1.5")),
    ]).pipe(Effect.provide(Script));
    for (const error of failures) {
      assert(error._tag === "TransportError", error._tag);
      assert.strictEqual(error.reason._tag, "WrongChain");
    }
    assert.deepStrictEqual(yield* after, { ethereum: before.ethereum, base: before.base });
  }),
);

live(
  "guides/multi-chain: height.ts on a chain the app has no node for, and a key that signs on each chain",
  Effect.gen(function* () {
    const { height, pay } = yield* guide;
    const { urls, transports, before, bob } = yield* setup;
    const Script = Layer.merge(Chains(urls), Alice);
    const blockOnBase = yield* Eth.blockNumber().pipe(Effect.provide(transports.base));
    assert.strictEqual(yield* height(8453).pipe(Effect.provide(Script)), blockOnBase);
    assert.strictEqual(
      yield* height(10).pipe(Effect.provide(Script)),
      "This app is not on that chain",
    );

    const lines = yield* Effect.all([pay("ethereum", bob, "1"), pay("base", bob, "1")], {
      concurrency: "unbounded",
    }).pipe(Effect.provide(Script));
    assert.match(lines[0], /^Ethereum: 0x/);
    // A transaction as the node has it: its nonce, and the chain it was signed for.
    const sent = (line: string) =>
      Effect.map(
        Eth.getTransactionByHash(line.slice(line.indexOf("0x")) as `0x${string}`),
        (transaction) => transaction as unknown as { nonce: number; chainId: number },
      );
    const one = yield* sent(lines[0]).pipe(Effect.provide(transports.ethereum));
    const two = yield* sent(lines[1]).pipe(Effect.provide(transports.base));
    // a counter per chain: the same nonce on both, and each transaction is for its chain
    assert.deepStrictEqual([one.nonce, two.nonce], [before.ethereum.sent, before.base.sent]);
    assert.strictEqual(one.nonce, two.nonce);
    assert.deepStrictEqual([one.chainId, two.chainId], [1, 8453]);
  }),
);

live(
  "guides/multi-chain: a contract carries no chain, and a program checks the one it is on",
  Effect.gen(function* () {
    const { urls, alice } = yield* setup;
    const balance = Erc20(USDC.base).balanceOf(alice);

    // An app on one chain: its node is asked its chain with the first request.
    const sent: Array<string> = [];
    const outcome = yield* Effect.gen(function* () {
      // the node is the one of Base: the check passes, and the read is the one of Base
      yield* onlyOn(8453);
      const held = yield* balance;
      // the same program, expected on mainnet: it stops before it reads
      const refused = yield* onlyOn(1).pipe(Effect.andThen(balance), Effect.flip);
      return { held, refused };
    }).pipe(Effect.provide(Transport.layer(base.pipe(counted(urls.base, sent)))));
    assert.strictEqual(outcome.held, 7n * UNIT);
    assert.deepStrictEqual(outcome.refused, new WrongChain({ expected: 1, actual: 8453 }));
    // the node was asked its chain once, with the read: neither check asked anything
    assert.deepStrictEqual(sent, ["eth_chainId", "eth_call"]);

    // Under `Transport.on`, the chain is the one of the entry, once its node was checked.
    const onBase: Array<string> = [];
    const Chains = Transport.chains([base.pipe(counted(urls.base, onBase))]);
    yield* Effect.gen(function* () {
      yield* onlyOn(8453).pipe(Transport.on(8453));
      const refused = yield* onlyOn(1).pipe(Transport.on(8453), Effect.flip);
      assert.deepStrictEqual(refused, new WrongChain({ expected: 1, actual: 8453 }));
      assert.deepStrictEqual(onBase, ["eth_chainId"]);
    }).pipe(Effect.provide(Chains));

    // A node given for a chain it is not on gives no answer: what it said is not passed on.
    const wrong: Array<string> = [];
    const Wrong = Transport.chains([base.pipe(counted(urls.ethereum, wrong))]);
    const error = yield* balance.pipe(Transport.on(8453), Effect.provide(Wrong), Effect.flip);
    assert.strictEqual(error._tag, "TransportError");
    assert.include(error.message, "given for Base (chain 8453) is on chain 1");
    assert.deepStrictEqual(wrong, ["eth_chainId", "eth_call"]);
  }),
);
