import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import {
  type Address,
  Call,
  Eip1193,
  Erc20,
  type Hex,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";
import * as FakeNode from "../call/fakeNode.ts";
import { chain } from "../harness/chains.ts";
import { TOKEN } from "../call/reads.ts";

type Node = ReturnType<typeof FakeNode.make>;

const account = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed" as Address.Address;
const HASH = `0x${"7e".repeat(32)}` as Hex.Hex;

/**
 * A wallet over the node `current` holds, which takes transactions. Its user moves it to
 * another chain by putting another node there, and it says nothing of it: no event is emitted.
 */
const walletOver = (current: { node: Node }): MockProvider.MockProvider =>
  MockProvider.make([
    ...["eth_chainId", "eth_call", "eth_getCode", "eth_blockNumber"].map(
      (method): MockProvider.Handler => ({
        method,
        respond: (params) =>
          Effect.suspend(() =>
            current.node.transport.request(method, params as ReadonlyArray<unknown>),
          ),
      }),
    ),
    { method: "eth_accounts", respond: () => Effect.succeed([account]) },
    { method: "eth_sendTransaction", respond: () => Effect.succeed(HASH) },
  ]);

const methodsOf = (provider: MockProvider.MockProvider) =>
  provider.requests.map(({ method }) => method);

describe("a wallet given for no chain, which its user moves with no word", () => {
  it.effect(
    "Transport.chainId, a read, a plan and a submission are of the chain it is on now",
    () =>
      Effect.gen(function* () {
        const one = FakeNode.make({ chainId: 1, contract: () => FakeNode.word(6) });
        const ten = FakeNode.make({ chainId: 10, contract: () => FakeNode.word(18) });
        const current = { node: one };
        const provider = walletOver(current);
        // kept for good by its definition, on a transport of a chain
        const decimals = Erc20(TOKEN).decimals();
        const transfer = Erc20(TOKEN).transfer(account, 1n);

        yield* Effect.gen(function* () {
          assert.strictEqual(yield* Transport.chainId, 1);
          assert.strictEqual(yield* decimals, 6);
          const [before] = yield* Tx.plan(transfer);
          assert.strictEqual(before?.chainId, 1);

          current.node = ten;
          assert.strictEqual(yield* Transport.chainId, 10);
          // chain 1's answer is not served for chain 10's read
          assert.strictEqual(yield* decimals, 18);
          const [step] = yield* Tx.plan(transfer);
          assert.strictEqual(step?.chainId, 10);
          const pending = yield* Tx.submit(transfer);
          assert.strictEqual(pending.chainId, 10);
        }).pipe(Effect.provide(Layer.merge(Eip1193.layer(provider), Signer.wallet(provider))));

        // sent on the chain the wallet is on: it was never asked to go back to chain 1
        assert.notInclude(methodsOf(provider), "wallet_switchEthereumChain");
        assert.deepStrictEqual(methodsOf(provider).slice(-2), [
          "eth_chainId",
          "eth_sendTransaction",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("the batching reader asks again whether the chain is ArbOS", () =>
    Effect.gen(function* () {
      // ArbOS, where Multicall3 says the number of an L1 block, then a chain that is not
      const arbitrum = FakeNode.make({ chainId: 42161, arbos: true, length: 10 });
      const ten = FakeNode.make({ chainId: 10, length: 20 });
      const current = { node: arbitrum };
      const provider = walletOver(current);
      const read = Call.all([Call.blockNumber, Erc20(TOKEN).balanceOf(account)]);

      yield* Effect.gen(function* () {
        const [onArbitrum] = yield* read;
        assert.strictEqual(onArbitrum, 9n);
        current.node = ten;
        const [onTen] = yield* read;
        assert.strictEqual(onTen, 19n);
      }).pipe(Effect.provide(Eip1193.layer(provider)));
    }).pipe(Effect.scoped),
  );

  it.effect("two who ask its chain at once share one eth_chainId, and the next asks again", () =>
    Effect.gen(function* () {
      const current = { node: FakeNode.make({ chainId: 1 }) };
      const provider = walletOver(current);
      yield* Effect.gen(function* () {
        const both = yield* Effect.all([Transport.chainId, Transport.chainId], {
          concurrency: "unbounded",
        });
        assert.deepStrictEqual(both, [1, 1]);
        assert.strictEqual(yield* Transport.chainId, 1);
      }).pipe(Effect.provide(Eip1193.bare(provider)));
      assert.deepStrictEqual(methodsOf(provider), ["eth_chainId", "eth_chainId"]);
    }).pipe(Effect.scoped),
  );

  it.effect("given to a chain, it is asked no more than its check", () =>
    Effect.gen(function* () {
      const current = { node: FakeNode.make({ chainId: 10 }) };
      const provider = walletOver(current);
      const ten = chain(10).pipe(Transport.eip1193(provider));
      const ids = yield* Effect.all([Transport.chainId, Transport.chainId, Transport.chainId]).pipe(
        Effect.provide(Transport.bare(ten)),
      );
      assert.deepStrictEqual(ids, [10, 10, 10]);
      assert.deepStrictEqual(methodsOf(provider), ["eth_chainId"]);
    }).pipe(Effect.scoped),
  );
});
