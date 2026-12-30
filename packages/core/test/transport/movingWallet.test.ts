import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Layer, Queue, Result, Stream } from "effect";
import {
  Abi,
  type Address,
  Call,
  Eip1193,
  Erc20,
  Fn,
  type Hex,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { TestClock } from "effect/testing";
import { Eth } from "../../src/rpc.ts";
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
    ...[
      "eth_chainId",
      "eth_call",
      "eth_getCode",
      "eth_blockNumber",
      "eth_getBlockByNumber",
      "eth_getBlockByHash",
    ].map((method): MockProvider.Handler => ({
      method,
      respond: (params) =>
        Effect.suspend(() =>
          current.node.transport.request(method, params as ReadonlyArray<unknown>),
        ),
    })),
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

  it.effect("another reader over the wallet keeps what it learns for one group", () =>
    Effect.gen(function* () {
      const arbitrum = FakeNode.make({ chainId: 42161, arbos: true, length: 10 });
      const ten = FakeNode.make({ chainId: 10, length: 20 });
      const current = { node: arbitrum };
      const provider = walletOver(current);
      const read = Call.all([Call.blockNumber, Erc20(TOKEN).balanceOf(account)]);

      yield* Effect.gen(function* () {
        assert.strictEqual((yield* read)[0], 9n);
        current.node = ten;
        assert.strictEqual((yield* read)[0], 19n);
      }).pipe(Effect.provide(Layer.merge(Eip1193.bare(provider), Call.batching())));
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

  it.effect("given to a chain, its chain is that one, and it is not asked", () =>
    Effect.gen(function* () {
      const current = { node: FakeNode.make({ chainId: 10 }) };
      const provider = walletOver(current);
      const ten = chain(10).pipe(Transport.eip1193(provider));
      const ids = yield* Effect.all([Transport.chainId, Transport.chainId, Transport.chainId]).pipe(
        Effect.provide(Transport.bare(ten)),
      );
      assert.deepStrictEqual(ids, [10, 10, 10]);
      assert.deepStrictEqual(methodsOf(provider), []);
    }).pipe(Effect.scoped),
  );
});

describe("what the reader of Eip1193.layer learns of a chain, through a wallet given for no chain", () => {
  /** The methods since the `from`th request. */
  const since = (provider: MockProvider.MockProvider, from: number) =>
    methodsOf(provider).slice(from);

  it.effect("whether it is ArbOS: asked once for a chain, then one eth_chainId a group", () =>
    Effect.gen(function* () {
      const arbitrum = FakeNode.make({ chainId: 42161, arbos: true, length: 10 });
      const ten = FakeNode.make({ chainId: 10, length: 20 });
      const current = { node: arbitrum };
      const provider = walletOver(current);
      const read = Call.all([Call.blockNumber, Erc20(TOKEN).balanceOf(account)]);

      yield* Effect.gen(function* () {
        assert.strictEqual((yield* read)[0], 9n);
        // ArbSys answered the id the wallet gave, beside an eth_chainId of its own: that proves
        // the chain, and it is not asked again after the group
        assert.deepStrictEqual([...methodsOf(provider)].sort(), [
          "eth_call",
          "eth_call",
          "eth_call",
          "eth_chainId",
          "eth_chainId",
          "eth_getCode",
        ]);
        // known: read as ArbOS at once
        const before = provider.requests.length;
        assert.strictEqual((yield* read)[0], 9n);
        assert.deepStrictEqual(since(provider, before), ["eth_chainId", "eth_call"]);

        current.node = ten;
        assert.strictEqual((yield* read)[0], 19n);
        // back on Arbitrum: what was learnt of it is used again
        current.node = arbitrum;
        const back = provider.requests.length;
        assert.strictEqual((yield* read)[0], 9n);
        assert.deepStrictEqual(since(provider, back), ["eth_chainId", "eth_call"]);

        // a read of the block number alone is the plain method: nothing more
        const alone = provider.requests.length;
        assert.strictEqual(yield* Call.blockNumber, 9n);
        assert.deepStrictEqual(yield* Call.all([Call.blockNumber, Call.blockNumber]), [9n, 9n]);
        assert.deepStrictEqual(since(provider, alone), ["eth_blockNumber", "eth_blockNumber"]);
      }).pipe(Effect.provide(Eip1193.layer(provider)));
    }).pipe(Effect.scoped),
  );

  it.effect("how the base fee is read: asked once for a chain, and never given to another", () =>
    Effect.gen(function* () {
      // a node that pays the fee a call offers, then one that answers the fee it was offered
      const paying = FakeNode.make({ chainId: 1, baseFee: 7n });
      const echoing = FakeNode.make({ chainId: 324, baseFee: 9n, fee: "echoed" });
      const current = { node: paying };
      const provider = walletOver(current);
      const read = Call.all([Call.baseFee, Erc20(TOKEN).balanceOf(account)]);

      yield* Effect.gen(function* () {
        assert.strictEqual((yield* read)[0], 7n);
        // learnt on the chain the wallet said, kept once it says that chain again
        assert.deepStrictEqual(methodsOf(provider), [
          "eth_chainId",
          "eth_call",
          "eth_call",
          "eth_chainId",
        ]);
        const before = provider.requests.length;
        assert.strictEqual((yield* read)[0], 7n);
        assert.deepStrictEqual(since(provider, before), ["eth_chainId", "eth_call"]);

        current.node = echoing;
        // the true base fee: the header of the block, then the group at its hash
        assert.strictEqual((yield* read)[0], 9n);
      }).pipe(Effect.provide(Eip1193.layer(provider)));
    }).pipe(Effect.scoped),
  );

  it.effect("a chain without Multicall3 leaves nothing to the next one", () =>
    Effect.gen(function* () {
      const bare = FakeNode.make({ chainId: 1, deployed: false });
      const ten = FakeNode.make({ chainId: 10 });
      const current = { node: bare };
      const provider = walletOver(current);
      const read = Call.all([Erc20(TOKEN).balanceOf(account), Erc20(TOKEN).balanceOf(TOKEN)]);

      yield* Effect.gen(function* () {
        yield* read;
        current.node = ten;
        const before = provider.requests.length;
        yield* read;
        // asked where Multicall3 is, with no code placed by an override
        const asked = provider.requests.slice(before);
        assert.deepStrictEqual(
          asked.map(({ method }) => method),
          ["eth_call"],
        );
        assert.lengthOf(asked[0]!.params as ReadonlyArray<unknown>, 2);
      }).pipe(Effect.provide(Eip1193.layer(provider)));
    }).pipe(Effect.scoped),
  );

  it.effect("a lone read under an override asks the chain, and what it learnt is used again", () =>
    Effect.gen(function* () {
      const current = { node: FakeNode.make({ chainId: 42161, arbos: true, length: 10 }) };
      const provider = walletOver(current);
      const read = Call.blockNumber.pipe(Call.stateOverride({ [account]: { balance: 1n } }));

      yield* Effect.gen(function* () {
        assert.strictEqual(yield* read, 9n);
        const before = provider.requests.length;
        assert.strictEqual(yield* read, 9n);
        assert.deepStrictEqual(since(provider, before), ["eth_chainId", "eth_call"]);
      }).pipe(Effect.provide(Eip1193.layer(provider)));
    }).pipe(Effect.scoped),
  );

  it.effect("a wallet that cannot say its chain fails only the reads that need it", () =>
    Effect.gen(function* () {
      const busy = RpcError.fromWire({ code: -32005, message: "rate limited" });
      const current = {
        node: FakeNode.make({
          chainId: 42161,
          arbos: true,
          length: 10,
          before: (method) => (method === "eth_chainId" ? Effect.fail(busy) : Effect.void),
        }),
      };
      const provider = walletOver(current);
      const balance = Erc20(TOKEN).balanceOf(account);
      // two reads issued together: one group
      const reads = Effect.all([Effect.result(Call.blockNumber), Effect.result(balance)], {
        concurrency: "unbounded",
      });

      const [number, held] = yield* reads.pipe(Effect.provide(Eip1193.layer(provider)));
      // whether ArbSys answers the id of the chain cannot be known: the number is not given
      assert.deepStrictEqual(number, Result.fail(busy));
      assert.isTrue(Result.isSuccess(held));
    }).pipe(Effect.scoped),
  );
});

describe("a wallet moved right after it said its chain: what was learnt there is kept for neither", () => {
  /**
   * A wallet on the node of `said`, moved to the node of `to` right after its first
   * `eth_chainId`: what the group asks next is asked of the chain it moved to.
   */
  const movedAfterItSaid = (said: FakeNode.Options, to: FakeNode.Options) => {
    const there = FakeNode.make(to);
    let moved = false;
    const here = FakeNode.make({
      ...said,
      before: (method) =>
        Effect.sync(() => {
          if (method !== "eth_chainId" || moved) return;
          moved = true;
          current.node = there;
        }),
    });
    const current = { node: here };
    return { here, there, current, provider: walletOver(current) };
  };
  const read = Call.all([Call.blockNumber, Erc20(TOKEN).balanceOf(account)]);

  it.effect("it said Arbitrum and read on chain 10: Arbitrum is still read as ArbOS", () =>
    Effect.gen(function* () {
      const { here, current, provider } = movedAfterItSaid(
        { chainId: 42161, arbos: true, length: 10 },
        { chainId: 10, length: 20 },
      );
      yield* Effect.gen(function* () {
        yield* read;
        current.node = here;
        assert.strictEqual((yield* read)[0], 9n);
        assert.strictEqual((yield* read)[0], 9n);
      }).pipe(Effect.provide(Eip1193.layer(provider)));
    }).pipe(Effect.scoped),
  );

  it.effect("it said chain 10 and read on Arbitrum: chain 10 is not taken for ArbOS", () =>
    Effect.gen(function* () {
      const { here, current, provider } = movedAfterItSaid(
        { chainId: 10, length: 20 },
        { chainId: 42161, arbos: true, length: 10 },
      );
      yield* Effect.gen(function* () {
        // read on Arbitrum, as Arbitrum: ArbSys is asked beside the chain the wallet is on then
        assert.strictEqual((yield* read)[0], 9n);
        current.node = here;
        assert.strictEqual((yield* read)[0], 19n);
        assert.strictEqual((yield* read)[0], 19n);
      }).pipe(Effect.provide(Eip1193.layer(provider)));
    }).pipe(Effect.scoped),
  );

  it.effect("it said Arbitrum and read on Nova: Nova is read as ArbOS, and kept for neither", () =>
    Effect.gen(function* () {
      const { here, current, provider } = movedAfterItSaid(
        { chainId: 42161, arbos: true, length: 10 },
        { chainId: 42170, arbos: true, length: 30 },
      );
      yield* Effect.gen(function* () {
        assert.strictEqual((yield* read)[0], 29n);
        current.node = here;
        assert.strictEqual((yield* read)[0], 9n);
      }).pipe(Effect.provide(Eip1193.layer(provider)));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "the check after a group is a request of its own: it never takes the answer of another on its way",
    () =>
      Effect.gen(function* () {
        const arbitrum = FakeNode.make({ chainId: 42161, arbos: true, length: 10 });
        const ten = FakeNode.make({ chainId: 10, length: 20 });
        const current = { node: arbitrum };
        // the first group's probes are on their way
        const probing = Deferred.makeUnsafe<void>();
        // the second group's eth_chainId was answered on Arbitrum, and the wallet is on chain 10
        const moved = Deferred.makeUnsafe<void>();
        // that answer, on its way back
        const held = Deferred.makeUnsafe<void>();
        let said = 0;
        const provider = MockProvider.make(
          ["eth_chainId", "eth_call", "eth_getCode", "eth_blockNumber"].map(
            (method): MockProvider.Handler => ({
              method,
              respond: (params) =>
                Effect.gen(function* () {
                  const asked = params as ReadonlyArray<unknown>;
                  if (method === "eth_chainId" && ++said === 2) {
                    const answer = yield* arbitrum.transport.request(method, asked);
                    current.node = ten;
                    Deferred.doneUnsafe(moved, Exit.void);
                    yield* Deferred.await(held);
                    return answer;
                  }
                  if (method !== "eth_chainId" && said === 1) {
                    Deferred.doneUnsafe(probing, Exit.void);
                    yield* Deferred.await(moved);
                  }
                  return yield* Effect.suspend(() => current.node.transport.request(method, asked));
                }),
            }),
          ),
        );

        yield* Effect.gen(function* () {
          // the first group is told Arbitrum, then learns on chain 10 that it is not ArbOS
          const first = yield* Effect.forkChild(read);
          yield* Deferred.await(probing);
          const second = yield* Effect.forkChild(read);
          // the first group checks the chain while the second group's answer is on its way: a
          // few turns of the scheduler, and no clock
          yield* Deferred.await(moved);
          for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
          Deferred.doneUnsafe(held, Exit.void);
          yield* Fiber.join(first);
          yield* Fiber.join(second);

          // what was learnt on chain 10 is not kept for Arbitrum
          current.node = arbitrum;
          assert.strictEqual((yield* read)[0], 9n);
        }).pipe(Effect.provide(Eip1193.layer(provider)));
      }).pipe(Effect.scoped),
  );

  it.effect("it said zkSync and read on a chain that pays the fee: zkSync's is still true", () =>
    Effect.gen(function* () {
      const { here, current, provider } = movedAfterItSaid(
        { chainId: 324, baseFee: 9n, fee: "echoed" },
        { chainId: 1, baseFee: 7n },
      );
      const fee = Call.all([Call.baseFee, Erc20(TOKEN).balanceOf(account)]);
      yield* Effect.gen(function* () {
        yield* fee;
        current.node = here;
        assert.strictEqual((yield* fee)[0], 9n);
        assert.strictEqual((yield* fee)[0], 9n);
      }).pipe(Effect.provide(Eip1193.layer(provider)));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "it said chain 10 and read on a chain without Multicall3 that refuses overrides: chain 10 still batches",
    () =>
      Effect.gen(function* () {
        const { here, current, provider } = movedAfterItSaid(
          { chainId: 10 },
          { chainId: 1, deployed: false, overrides: "refused" },
        );
        yield* Effect.gen(function* () {
          yield* read;
          current.node = here;
          const before = provider.requests.length;
          yield* read;
          // one eth_call to Multicall3 where it is, with no code placed by an override: not each
          // read alone, as on a node that refuses overrides
          const asked = provider.requests.slice(before);
          const calls = asked.filter(({ method }) => method === "eth_call");
          assert.lengthOf(calls, 1);
          assert.lengthOf(calls[0]!.params as ReadonlyArray<unknown>, 2);
          assert.notInclude(
            asked.map(({ method }) => method),
            "eth_blockNumber",
          );
        }).pipe(Effect.provide(Eip1193.layer(provider)));
      }).pipe(Effect.scoped),
  );
});

describe("a wallet given for a chain, which its user moves with no word", () => {
  const OTHER = "0x00000000000000000000000000000000000000aa" as Address.Address;
  /** The reasons a transport gave for failing. */
  const reasonOf = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
    Effect.map(Effect.flip(effect), (error) =>
      error instanceof TransportError.TransportError ? error.reason._tag : error,
    );
  const moved = (onBase: FakeNode.Options = {}, onTen: FakeNode.Options = {}) => {
    const ten = FakeNode.make({ chainId: 10, contract: () => FakeNode.word(6), ...onTen });
    const base = FakeNode.make({ chainId: 8453, contract: () => FakeNode.word(18), ...onBase });
    const current = { node: ten };
    const provider = walletOver(current);
    // a memory of its own: what another test read on these chains is not there
    const layer = Layer.merge(
      Transport.layer(chain(10).pipe(Transport.eip1193(provider))),
      Call.caching({}),
    );
    return { ten, base, current, provider, layer };
  };

  it.effect("a read made on another chain fails, and nothing of that chain is kept", () =>
    Effect.gen(function* () {
      const { ten, base, current, layer } = moved();
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Erc20(TOKEN).decimals(), 6);
        current.node = base;
        // kept for good by its definition: a wrong answer would be there for all later reads
        assert.strictEqual(yield* reasonOf(Erc20(OTHER).decimals()), "WrongChain");
        assert.strictEqual(yield* reasonOf(Erc20(OTHER).totalSupply()), "WrongChain");
        // what is kept is of the chain the wallet was given for
        assert.strictEqual(yield* Erc20(TOKEN).decimals(), 6);
        current.node = ten;
        assert.strictEqual(yield* Erc20(OTHER).decimals(), 6);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );

  it.effect("what is not a read is not sent to another chain", () =>
    Effect.gen(function* () {
      const { base, current, provider, layer } = moved();
      yield* Effect.gen(function* () {
        const { request } = yield* Transport.Transport;
        assert.strictEqual(yield* request("eth_sendTransaction", [{}]), HASH);
        current.node = base;
        assert.strictEqual(yield* reasonOf(request("eth_sendTransaction", [{}])), "WrongChain");
        assert.strictEqual(
          methodsOf(provider).filter((method) => method === "eth_sendTransaction").length,
          1,
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );

  it.effect("a read leaves beside the question, and what is no read after it", () =>
    Effect.gen(function* () {
      const said = yield* Deferred.make<void>();
      const { provider, layer } = moved(
        {},
        { before: (method) => (method === "eth_chainId" ? Deferred.await(said) : Effect.void) },
      );
      yield* Effect.gen(function* () {
        const { request } = yield* Transport.Transport;
        const reading = yield* Effect.forkChild(request("eth_blockNumber", []));
        const sending = yield* Effect.forkChild(request("eth_sendTransaction", [{}]));
        for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
        // both ask, and the read did not wait for the answer
        assert.deepStrictEqual(methodsOf(provider).toSorted(), [
          "eth_blockNumber",
          "eth_chainId",
          "eth_chainId",
        ]);
        yield* Deferred.succeed(said, undefined);
        yield* Fiber.join(reading);
        assert.strictEqual(yield* Fiber.join(sending), HASH);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );

  it.effect("one that does not say its chain in time fails the read", () =>
    Effect.gen(function* () {
      const { layer } = moved(
        {},
        { before: (method) => (method === "eth_chainId" ? Effect.never : Effect.void) },
      );
      const reading = yield* Effect.forkChild(
        Erc20(TOKEN)
          .totalSupply()
          .pipe(
            Effect.provideService(Transport.Timeout, "5 seconds"),
            Effect.provide(layer),
            Effect.exit,
          ),
      );
      yield* TestClock.adjust("4 seconds");
      assert.isUndefined(reading.pollUnsafe());
      yield* TestClock.adjust("1 second");
      assert.strictEqual(yield* reasonOf(Effect.flatten(Fiber.join(reading))), "Timeout");
    }).pipe(Effect.scoped),
  );

  it.effect("a revert is given once the wallet said its chain, as an answer is", () =>
    Effect.gen(function* () {
      const { base, current, layer } = moved({
        contract: () => ({ revert: "0x" }),
        // the revert is there first
        before: (method) =>
          method === "eth_chainId" ? Effect.repeat(Effect.yieldNow, { times: 20 }) : Effect.void,
      });
      current.node = base;
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* reasonOf(Erc20(TOKEN).totalSupply()), "WrongChain");
        const maybe = Fn.optional(Fn.view("decimals", { outputs: Abi.uint8 }));
        // it is not said to lack the function
        assert.strictEqual(yield* reasonOf(maybe().at(TOKEN)), "WrongChain");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );

  describe("moved once it said its chain, before it answers the read", () => {
    /** On chain 10 when it is asked its chain, on Base when it answers the first read after that. */
    const between = () => {
      const made = moved(
        {},
        {
          before: (method) =>
            Effect.sync(() => {
              if (method === "eth_chainId") made.current.node = made.base;
            }),
        },
      );
      return made;
    };
    const chainsAsked = (provider: MockProvider.MockProvider) =>
      methodsOf(provider).filter((method) => method === "eth_chainId").length;

    it.effect("a read that is kept asks its chain again: it fails, and nothing is kept", () =>
      Effect.gen(function* () {
        const { ten, current, provider, layer } = between();
        yield* Effect.gen(function* () {
          assert.strictEqual(yield* reasonOf(Erc20(TOKEN).decimals()), "WrongChain");
          assert.strictEqual(chainsAsked(provider), 2);
          current.node = FakeNode.make({ chainId: 10, contract: () => FakeNode.word(6) });
          assert.strictEqual(yield* Erc20(TOKEN).decimals(), 6);
        }).pipe(Effect.provide(layer));
        assert.isAbove(ten.requests.length, 0);
      }).pipe(Effect.scoped),
    );

    it.effect("one that is kept for a minute asks its chain again too", () =>
      Effect.gen(function* () {
        const { current, layer } = between();
        const minute = Call.caching({
          functions: [Call.rule(Erc20.totalSupply, { timeToLive: "1 minute" })],
        });
        yield* Effect.gen(function* () {
          assert.strictEqual(yield* reasonOf(Erc20(TOKEN).totalSupply()), "WrongChain");
          current.node = FakeNode.make({ chainId: 10, contract: () => FakeNode.word(6) });
          assert.strictEqual(yield* Erc20(TOKEN).totalSupply(), 6n);
        }).pipe(Effect.provide(minute), Effect.provide(layer));
      }).pipe(Effect.scoped),
    );

    it.effect("in a group, the question is asked once for all, when one of them is kept", () =>
      Effect.gen(function* () {
        const { current, provider, layer } = between();
        const both = Effect.all(
          [reasonOf(Erc20(TOKEN).decimals()), reasonOf(Erc20(TOKEN).totalSupply())],
          { concurrency: "unbounded" },
        );
        yield* Effect.gen(function* () {
          assert.deepStrictEqual(yield* both, ["WrongChain", "WrongChain"]);
          assert.strictEqual(chainsAsked(provider), 2);
          current.node = FakeNode.make({ chainId: 10, contract: () => FakeNode.word(6) });
          assert.strictEqual(yield* Erc20(TOKEN).decimals(), 6);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped),
    );

    it.effect("one that is not kept is not asked twice", () =>
      Effect.gen(function* () {
        const { provider, layer } = moved();
        yield* Effect.gen(function* () {
          yield* Erc20(TOKEN).totalSupply();
          assert.strictEqual(chainsAsked(provider), 1);
          yield* Erc20(TOKEN).decimals();
          assert.strictEqual(chainsAsked(provider), 3);
          yield* Erc20(OTHER).decimals().pipe(Call.uncached);
          assert.strictEqual(chainsAsked(provider), 4);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped),
    );
  });

  it.effect.each([
    { capacity: undefined, kept: "in memory and in a store" },
    { capacity: 0, kept: "in a store alone" },
  ])("one that refuses to say its chain is believed, and not kept: $kept", ({ capacity }) =>
    Effect.gen(function* () {
      const refused = RpcError.fromWire({ code: 4001, message: "User rejected the request." });
      const { base, current, layer } = moved(
        {},
        { before: (method) => (method === "eth_chainId" ? Effect.fail(refused) : Effect.void) },
      );
      const store = new Map<string, string>();
      const caching = Call.caching({
        capacity,
        functions: [Call.rule(Erc20.decimals, { capacity })],
        store: Effect.succeed({
          get: (key: string) => Effect.sync(() => store.get(key)),
          set: (key: string, value: string) => Effect.sync(() => void store.set(key, value)),
        }),
      });
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Erc20(TOKEN).decimals(), 6);
        // read in a group too
        assert.deepStrictEqual(
          yield* Call.all([Erc20(TOKEN).decimals(), Erc20(OTHER).decimals()]),
          [6, 6],
        );
        assert.strictEqual(store.size, 0);
        // it says its chain again, and it is another one
        current.node = base;
        assert.strictEqual(yield* reasonOf(Erc20(TOKEN).decimals()), "WrongChain");
      }).pipe(Effect.provide(Layer.merge(layer, caching)));
    }).pipe(Effect.scoped),
  );

  it.effect("it is asked to move back, and for its accounts, wherever it is", () =>
    Effect.gen(function* () {
      const { base, current, provider, layer } = moved();
      yield* Effect.gen(function* () {
        const { request } = yield* Transport.Transport;
        current.node = base;
        // no handler for it: the wallet was given the request, and says that it has no such method
        const error = yield* Effect.flip(request("wallet_switchEthereumChain", [{}]));
        assert.notStrictEqual(error.reason._tag, "WrongChain");
        assert.deepStrictEqual(yield* request("eth_accounts", []), [account]);
        yield* Effect.flip(request("eth_requestAccounts", []));
        assert.deepStrictEqual(methodsOf(provider), [
          "wallet_switchEthereumChain",
          "eth_accounts",
          "eth_requestAccounts",
        ]);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );

  it.effect("what it pushes is given while it is there, wrapped or in a list too", () =>
    Effect.gen(function* () {
      const wrapping = Transport.wrap({ request: (request, next) => next(request) });
      const placed = [
        (provider: Eip1193.Provider) => chain(10).pipe(Transport.eip1193(provider)),
        (provider: Eip1193.Provider) => chain(10).pipe(Transport.eip1193(provider), wrapping),
        (provider: Eip1193.Provider) =>
          chain(10).pipe(Transport.fallback([Transport.eip1193(provider)])),
      ];
      for (const place of placed) {
        let on = "0xa";
        const provider = MockProvider.make([
          { method: "eth_chainId", respond: () => Effect.sync(() => on) },
          { method: "eth_subscribe", respond: () => Effect.succeed("0x1") },
          { method: "eth_unsubscribe", respond: () => Effect.succeed(true) },
        ]);
        const push = (result: Hex.Hex) =>
          Effect.sync(() =>
            provider.emit("message", {
              type: "eth_subscription",
              data: { subscription: "0x1", result },
            }),
          );
        const seen: Array<Hex.Hex> = [];
        const error = yield* Eth.subscribe.newPendingTransactions().pipe(
          Stream.runForEach((hash) =>
            Effect.suspend(() => {
              seen.push(hash);
              on = "0x2105";
              return push(HASH);
            }),
          ),
          Effect.flip,
          Effect.raceFirst(
            Effect.andThen(
              Effect.repeat(Effect.yieldNow, {
                until: () => methodsOf(provider).includes("eth_subscribe"),
              }),
              Effect.andThen(Effect.repeat(Effect.yieldNow, { times: 50 }), push(HASH)),
            ).pipe(Effect.andThen(Effect.never)),
          ),
          Effect.provide(Transport.layer(place(provider))),
        );
        assert.deepStrictEqual(seen, [HASH]);
        assert.isTrue(error._tag === "TransportError" && error.reason._tag === "WrongChain");
      }
    }).pipe(Effect.scoped),
  );

  describe("first in a list", () => {
    const listed = () => {
      const made = moved();
      const http = FakeNode.make({ chainId: 10, contract: () => FakeNode.word(7) });
      const byHand = Transport.fromLayer(
        Layer.succeed(Transport.Transport)({
          request: (method, params) =>
            /^(wallet_|eth_send)/.test(method)
              ? Effect.fail(RpcError.fromWire({ code: -32601, message: "no such method" }))
              : http.transport.request(method, params),
        }),
      );
      const list = Transport.fallback([Transport.eip1193(made.provider), byHand]);
      const layer = Transport.layer(chain(10).pipe(list));
      return { ...made, http, layer };
    };

    it.effect("on another chain, the next one is asked, for a read and for its chain", () =>
      Effect.gen(function* () {
        const { base, current, http, layer } = listed();
        yield* Effect.gen(function* () {
          assert.strictEqual(yield* Erc20(TOKEN).totalSupply(), 6n);
          assert.strictEqual(http.requests.length, 0);
          current.node = base;
          assert.strictEqual(yield* Erc20(TOKEN).totalSupply(), 7n);
          assert.strictEqual(yield* Transport.chainId, 10);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped),
    );

    it.effect("what it pushed is held by the next one that pushes", () =>
      Effect.gen(function* () {
        const NEXT = `0x${"8f".repeat(32)}` as Hex.Hex;
        let on = "0xa";
        const items = yield* Queue.unbounded<string>();
        const provider = MockProvider.make([
          { method: "eth_chainId", respond: () => Effect.sync(() => on) },
          { method: "eth_subscribe", respond: () => Effect.succeed("0x1") },
          { method: "eth_unsubscribe", respond: () => Effect.succeed(true) },
        ]);
        const next = Transport.fromLayer(
          Layer.mergeAll(
            Layer.succeed(Transport.Transport)({ request: () => Effect.succeed("0xa") }),
            Layer.succeed(Transport.Subscriptions)({
              subscribe: () => Stream.make(NEXT),
              opened: () =>
                Stream.concat(Stream.make({ id: "0x2", items: Stream.make(NEXT) }), Stream.never),
            }),
          ),
        );
        const push = Effect.sync(() =>
          provider.emit("message", {
            type: "eth_subscription",
            data: { subscription: "0x1", result: HASH },
          }),
        );
        const list = Transport.fallback([Transport.eip1193(provider), next]);
        yield* Effect.forkScoped(
          Eth.subscribe.newPendingTransactions().pipe(
            Stream.runForEach((hash) => Queue.offer(items, hash)),
            Effect.provide(Transport.layer(chain(10).pipe(list))),
          ),
        );
        while (!methodsOf(provider).includes("eth_subscribe")) yield* Effect.yieldNow;
        for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
        yield* push;
        assert.strictEqual(yield* Queue.take(items), HASH);
        on = "0x2105";
        yield* push;
        assert.strictEqual(yield* Queue.take(items), NEXT);
        // and the wallet is told to push no more, wherever it is
        assert.include(methodsOf(provider), "eth_unsubscribe");
      }).pipe(Effect.scoped),
    );

    it.effect("one that does not say its chain in time was given nothing: the next one sends", () =>
      Effect.gen(function* () {
        const silent = MockProvider.make([{ method: "eth_chainId", respond: () => Effect.never }]);
        const next = Transport.fromLayer(
          Layer.succeed(Transport.Transport)({
            request: (method) => Effect.succeed(method === "eth_chainId" ? "0xa" : HASH),
          }),
        );
        const list = Transport.fallback([Transport.eip1193(silent), next]);
        const sending = yield* Effect.forkChild(
          Transport.Transport.use(({ request }) => request("eth_sendTransaction", [{}])).pipe(
            Effect.provideService(Transport.Timeout, "5 seconds"),
            Effect.provide(Transport.layer(chain(10).pipe(list))),
          ),
        );
        yield* TestClock.adjust("5 seconds");
        assert.strictEqual(yield* Fiber.join(sending), HASH);
        assert.deepStrictEqual(methodsOf(silent), ["eth_chainId"]);
      }).pipe(Effect.scoped),
    );

    it.effect("what it is asked to send is not said to be lost: it was not given it", () =>
      Effect.gen(function* () {
        const { base, current, provider, layer } = listed();
        yield* Effect.gen(function* () {
          const { request } = yield* Transport.Transport;
          current.node = base;
          yield* Effect.flip(request("eth_sendTransaction", [{}]));
          assert.notInclude(methodsOf(provider), "eth_sendTransaction");
          // and it can still be asked to move
          yield* Effect.exit(request("wallet_switchEthereumChain", [{}]));
          assert.include(methodsOf(provider), "wallet_switchEthereumChain");
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped),
    );
  });
});
