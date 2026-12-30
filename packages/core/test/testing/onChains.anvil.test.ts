import { assert, layer } from "@effect/vitest";
import { Context, Deferred, Effect, Exit, Fiber, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { base, mainnet, optimism } from "../../src/chains.ts";
import {
  type Address,
  Call,
  Connection,
  type Hash,
  Signer,
  Transport,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Anvil, Eth, Wallet } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import * as Chain from "../harness/chain.ts";
import * as Leased from "../harness/leased.ts";
import * as Kit from "./kit.ts";
import { through } from "./kit.ts";

/** Two anvils: one says it is mainnet, the other that it is Base. */
class Urls extends Context.Service<Urls>()("test/Urls", {
  make: Effect.all(
    {
      mainnet: Leased.make({ args: ["--chain-id", "1"] }),
      base: Leased.make({ args: ["--chain-id", "8453"] }),
    },
    { concurrency: "unbounded" },
  ),
}) {}

const Chains = Layer.unwrap(
  Effect.map(Urls, (nodes) =>
    Transport.chains([
      mainnet.pipe(Transport.http(nodes.mainnet.httpUrl)),
      base.pipe(Transport.http(nodes.base.httpUrl)),
    ]),
  ),
).pipe(Layer.provide(Layer.effect(Urls, Urls.make)), Layer.provide(FetchHttpClient.layer));

const users = Kit.users.pipe(Transport.on(mainnet));

/** What an account holds on each chain, over what anvil gave it. */
const received = (account: Address.Address) =>
  Effect.map(
    Effect.all([
      Eth.getBalance(account, "latest").pipe(Transport.on(mainnet)),
      Eth.getBalance(account, "latest").pipe(Transport.on(base)),
    ]),
    (held) => held.map((balance) => balance - 10_000n * 10n ** 18n),
  );

// the clock is the real one: a wait for a block asks again after a while
layer(Chains, { timeout: "30 seconds", excludeTestServices: true })("TestWallet.onChains", (it) => {
  it.effect("sends to the node of the chain it is on", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.onChains({
        accounts: [alice],
        permitted: true,
        chains: [1, 8453],
      });
      const Page = Signer.wallet(wallet.provider);
      const pay = (value: bigint) => Tx.send({ to: bob, value }).pipe(Effect.provide(Page));

      yield* pay(1n).pipe(Transport.on(mainnet));
      assert.deepStrictEqual(yield* received(bob), [1n, 0n]);
      // the signer has it switch, and the money moves there
      yield* pay(20n).pipe(Transport.on(base));
      assert.deepStrictEqual(yield* received(bob), [1n, 20n]);

      // what the page reads through it comes from there too
      const reading = Eth.chainId().pipe(through(wallet));
      const count = Eth.getTransactionCount(alice, "latest").pipe(through(wallet));
      yield* pay(20n).pipe(Transport.on(base));
      assert.deepStrictEqual([yield* reading, yield* count], [8453, 2]);
      yield* wallet.setChain(1);
      assert.deepStrictEqual([yield* reading, yield* count], [1, 1]);
    }),
  );

  it.effect("a payment that waits as the page moves the wallet, by the wallet", () =>
    Effect.gen(function* () {
      const { ambire, metamask, rabby, rainbow } = TestWallet.profiles;
      const { alice, bob } = yield* users;
      // what Bob gets on mainnet, where the payment is for, and on Base
      for (const [like, ...gets] of [
        [rainbow, 0n, 1n],
        [rabby, 1n, 0n],
        [ambire, 1n, 0n],
        [metamask, 0n, 0n],
      ] as const) {
        const asked = yield* Deferred.make<void>();
        const answer = yield* Deferred.make<boolean>();
        const wallet = yield* TestWallet.onChains({
          accounts: [alice],
          permitted: true,
          chains: [1, 8453],
          like,
          approve: ({ method }) =>
            method === "eth_sendTransaction"
              ? Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(answer))
              : true,
        });
        const before = yield* received(bob);
        const payment = { from: alice, to: bob, value: 1n, chainId: 1 };
        const paying = yield* Wallet.sendTransaction(payment).pipe(
          through(wallet),
          Effect.exit,
          Effect.forkChild,
        );
        yield* Deferred.await(asked);
        yield* Wallet.switchEthereumChain({ chainId: 8453 }).pipe(through(wallet));
        yield* Deferred.succeed(answer, true);
        const sent = yield* Fiber.join(paying);
        // the wallet has its hash before the node has its block
        if (Exit.isSuccess(sent)) {
          yield* Chain.mined(sent.value).pipe(Transport.on(gets[0] > 0n ? mainnet : base));
        }
        const after = yield* received(bob);
        const got = after.map((balance, chain) => balance - before[chain]!);
        assert.deepStrictEqual(got, gets, like._tag);
      }
    }),
  );

  it.effect("a payment its user agreed to as it was taken away is not sent", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const asked = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<boolean>();
      const wallet = yield* TestWallet.onChains({
        accounts: [alice],
        permitted: true,
        chains: [1, 8453],
        // the switch takes the payment away, in the turn both are agreed to
        approve: ({ method }) =>
          method === "eth_sendTransaction"
            ? Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(answer))
            : Deferred.succeed(answer, true),
      });
      const before = yield* received(bob);
      const paying = yield* Wallet.sendTransaction({ from: alice, to: bob, value: 1n }).pipe(
        through(wallet),
        Effect.flip,
        Effect.forkChild,
      );
      yield* Deferred.await(asked);
      yield* Wallet.switchEthereumChain({ chainId: 8453 }).pipe(through(wallet));
      const refused = yield* Fiber.join(paying);
      assert.strictEqual(refused._tag === "RpcError" && refused.code, 4001);
      assert.deepStrictEqual(yield* received(bob), before);
    }),
  );

  it.effect(
    "is the transport of a chain, and the signer moves it back when its user moved it",
    () =>
      Effect.gen(function* () {
        const { alice, bob } = yield* users;
        const wallet = yield* TestWallet.onChains({
          accounts: [alice],
          permitted: true,
          chains: [8453, 1],
        });
        const overIt = (onWrongChain: "switch" | "fail") =>
          Effect.provide(
            Layer.merge(
              Transport.layer(base.pipe(Transport.eip1193(wallet.provider))),
              Signer.wallet(wallet.provider, { onWrongChain }),
            ),
          );
        const before = yield* received(bob);

        yield* Effect.gen(function* () {
          const height = yield* Call.blockNumber;
          yield* wallet.setChain(1);
          // it is read on no other chain than its own
          const elsewhere = yield* Effect.flip(Call.blockNumber);
          assert.isTrue(
            elsewhere._tag === "TransportError" && elsewhere.reason._tag === "WrongChain",
          );
          // asked to send, the signer moves it, and what is read after that is on Base
          const receipt = yield* Tx.send({ to: bob, value: 5n });
          assert.strictEqual(receipt.status, "success");
          assert.isAbove(Number(yield* Call.blockNumber), Number(height));
        }).pipe(overIt("switch"));
        assert.deepStrictEqual(yield* received(bob), [before[0]!, before[1]! + 5n]);

        // a signer that may not move it says so, and nothing is sent
        yield* wallet.setChain(1);
        const refused = yield* Tx.send({ to: bob, value: 5n }).pipe(overIt("fail"), Effect.flip);
        assert.isTrue(refused._tag === "SignerError" && refused.reason._tag === "ChainMismatch");
        assert.deepStrictEqual(yield* received(bob), [before[0]!, before[1]! + 5n]);
      }),
  );

  it.effect("follows a batch where it was sent, after its user went to another chain", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.onChains({
        accounts: [alice],
        permitted: true,
        chains: [8453, 1],
      });
      const before = yield* received(bob);
      const { id } = yield* Wallet.sendCalls({
        version: "2.0.0",
        chainId: 8453,
        atomicRequired: true,
        calls: [
          { to: bob, value: 3n },
          { to: bob, value: 4n },
        ],
      }).pipe(through(wallet));
      yield* wallet.setChain(1);
      yield* Chain.mined(id as Hash.Hash).pipe(Transport.on(base));
      const status = yield* Wallet.getCallsStatus(id).pipe(through(wallet));
      assert.deepStrictEqual([status.status, status.chainId], [200, 8453]);
      assert.deepStrictEqual(yield* received(bob), [before[0]!, before[1]! + 7n]);
      // the account is no contract any more, on the chain it left
      const code = Eth.getCode(alice, "latest").pipe(Transport.on(base));
      assert.strictEqual(yield* code, "0x");
    }),
  );

  it.effect("sends a batch on the chain it names, like Ambire, whichever the page is on", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const like = TestWallet.profiles.ambire;
      const wallet = yield* TestWallet.onChains({
        accounts: [alice],
        permitted: true,
        chains: [1, 8453],
        like,
      });
      const before = yield* received(bob);
      yield* Wallet.sendCalls({
        version: "2.0.0",
        from: alice,
        chainId: 8453,
        atomicRequired: true,
        calls: [{ to: bob, value: 5n }],
      }).pipe(through(wallet));
      assert.strictEqual(yield* Wallet.chainId().pipe(through(wallet)), 1);
      // its id is no hash: what it paid is what there is to wait for
      const after = yield* Effect.repeat(received(bob), {
        until: (held) => held.some((balance, index) => balance !== before[index]),
      });
      assert.deepStrictEqual(after, [before[0]!, before[1]! + 5n]);
    }),
  );

  it.effect("remembers over a reload which chain has the code of a batch, and puts it back", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const options = { accounts: [alice], permitted: true, chains: [1, 8453] } as const;
      const codes = Effect.all([
        Eth.getCode(alice, "latest").pipe(Transport.on(mainnet)),
        Eth.getCode(alice, "latest").pipe(Transport.on(base)),
      ]);
      yield* Anvil.setAutomine(false).pipe(Transport.on(base));
      const before = yield* TestWallet.onChains(options);
      yield* before.setChain(8453);
      const { id } = yield* Wallet.sendCalls({
        version: "2.0.0",
        chainId: 8453,
        atomicRequired: true,
        calls: [{ to: bob, value: 1n }],
      }).pipe(through(before));
      const memory: TestWallet.Memory = JSON.parse(JSON.stringify(yield* before.memory));
      assert.deepStrictEqual(memory.placed, [
        { account: alice, own: "0x", pending: [id as Hash.Hash], chainId: 8453 },
      ]);

      const after = yield* TestWallet.onChains({ ...options, memory });
      yield* Anvil.mine().pipe(Transport.on(base));
      const status = yield* Wallet.getCallsStatus(id).pipe(through(after));
      assert.deepStrictEqual([status.status, status.chainId], [200, 8453]);
      assert.deepStrictEqual(yield* codes, ["0x", "0x"]);
      assert.deepStrictEqual((yield* after.memory).placed, []);
    }).pipe(Effect.ensuring(Effect.ignore(Anvil.setAutomine(true).pipe(Transport.on(base))))),
  );

  it.effect("sends on a chain the page has it add", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.onChains({ accounts: [alice], chains: [1] });
      const before = yield* received(bob);
      yield* Effect.gen(function* () {
        yield* Connection.connect(wallet.wallet);
        yield* Connection.switchChain(base);
        yield* Tx.send({ to: bob, value: 5n }).pipe(Transport.on(base));
      }).pipe(
        Effect.provide(
          Signer.connected().pipe(
            Layer.provideMerge(Connection.layer()),
            Layer.provide(Wallets.of([wallet.wallet])),
          ),
        ),
      );
      assert.deepStrictEqual(yield* received(bob), [before[0]!, before[1]! + 5n]);
    }),
  );

  it.effect("refuses on a chain that has no node, and opens no window", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const windows: Array<string> = [];
      const wallet = yield* TestWallet.onChains({
        accounts: [alice],
        permitted: true,
        chains: [1, optimism.id],
        approve: ({ method }) => windows.push(method) > 0,
      });
      yield* wallet.setChain(optimism.id);
      const sending = Wallet.sendTransaction({ to: bob, value: 1n }).pipe(through(wallet));
      const error = yield* Effect.flip(sending);
      assert.strictEqual(error._tag, "RpcError");
      assert.strictEqual("code" in error && error.code, 4901);
      assert.include(error.message, "No transport was given for chain 10");
      assert.deepStrictEqual(windows, []);
      // a message is signed on any chain
      yield* Wallet.personalSign("0x1234", alice).pipe(through(wallet));
      assert.deepStrictEqual(windows, ["personal_sign"]);
    }),
  );
});
