import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Cache, Effect } from "effect";
import { Abi, Call, Contract, Erc20, Fn } from "../../src/index.ts";
import { TypeId } from "../../src/contract/internal/function.ts";
import { callsOf } from "./aggregates.ts";
import * as FakeNode from "./fakeNode.ts";
import { TOKEN } from "./reads.ts";

type Node = ReturnType<typeof FakeNode.make>;

/** The calls each `eth_call` the node got carried: an aggregate's, or 1 for a call of its own. */
const sent = (node: Node) => callsOf(node).map(({ calls }) => calls?.length ?? 1);

// A quoter, as its ABI says it: nonpayable, since it swaps and reverts to give the result. The
// fake node's contract answers each quote with its amount.
const QuoterV2 = Abi.parse(["function quote(uint256 amountIn) returns (uint256 amountOut)"]);
const Quoter = Contract.rules(QuoterV2, { quote: { sideEffects: false, gas: 500_000n } });
const amounts = Array.from({ length: 100 }, (_, index) => BigInt(index + 1));

const quotes = Effect.forEach(amounts, (amountIn) => Quoter(TOKEN).quote(amountIn), {
  concurrency: "unbounded",
});

describe("sideEffects: false", () => {
  it.effect("makes the call of a nonpayable function a read, alone and in Call.all", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      assert.strictEqual(yield* Quoter(TOKEN).quote(7n).pipe(node.provide), 7n);
      assert.deepStrictEqual(
        yield* Call.all([Quoter(TOKEN).quote(1n), Quoter.quote(2n).at(TOKEN)]).pipe(node.provide),
        [1n, 2n],
      );
      assert.deepStrictEqual(sent(node), [1, 2]);
      // a view for whoever calls it; what its ABI says stays in what it says
      assert.strictEqual(Quoter.quote.mutability, "view");
      assert.strictEqual(Quoter.quote[TypeId].rules.sideEffects, false);
      assert.strictEqual(QuoterV2.quote.mutability, "nonpayable");
    }),
  );

  it.effect("is kept like a view's, when its rule says so", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const Kept = Contract.rules(QuoterV2, {
        quote: { sideEffects: false, cache: { timeToLive: "1 minute" } },
      });
      yield* Effect.all([Kept(TOKEN).quote(3n), Kept(TOKEN).quote(3n)], { concurrency: 1 }).pipe(
        node.provide,
      );
      assert.deepStrictEqual(sent(node), [1]);
      // Fn.rules says it of one function
      const quote = Fn.rules(QuoterV2.quote, { sideEffects: false, cache: { timeToLive: 0 } });
      assert.strictEqual(yield* quote(4n).at(TOKEN).pipe(node.provide), 4n);
    }),
  );

  it("leaves the function as it was sent, when not said", () => {
    const call = QuoterV2(TOKEN).quote(1n);
    assert.isFalse(Effect.isEffect(call));
    // the quoter whose other functions were ruled still sends this one
    const Other = Contract.rules(QuoterV2, {});
    assert.isFalse(Effect.isEffect(Other(TOKEN).quote(1n)));
    assert.isTrue(Effect.isEffect(Quoter(TOKEN).quote(1n)));
  });

  it.effect("is not a rule of the cache: a function that says only it is read past it", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const quote = Fn.rules(QuoterV2.quote, { sideEffects: false });
      yield* Effect.all([quote(5n).at(TOKEN), quote(5n).at(TOKEN)], { concurrency: 1 }).pipe(
        Effect.provide(Call.direct),
        node.provide,
      );
      assert.lengthOf(sent(node), 2);
    }),
  );

  it("leaves another nonpayable function a write", () => {
    const Two = Abi.parse([
      "function quote(uint256 amountIn) returns (uint256 amountOut)",
      "function swap(uint256 amountIn) returns (uint256 amountOut)",
    ]);
    const Ruled = Contract.rules(Two, { quote: { sideEffects: false } });
    assert.isTrue(Effect.isEffect(Ruled(TOKEN).quote(1n)));
    assert.isFalse(Effect.isEffect(Ruled(TOKEN).swap(1n)));
    assert.strictEqual(Ruled.swap.mutability, "nonpayable");
    expectTypeOf(Ruled(TOKEN).quote(1n)).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf(Ruled(TOKEN).swap(1n)).toEqualTypeOf<Call.Write<bigint>>();
  });

  it("under a name several share, reads under its signature and is sent under the name", () => {
    const Overloaded = Abi.parse([
      "function quote(uint256 amountIn) returns (uint256 amountOut)",
      "function quote(uint256 amountIn, uint256 fee) returns (uint256 amountOut)",
    ]);
    const Ruled = Contract.rules(Overloaded, { "quote(uint256)": { sideEffects: false } });
    const at = Ruled(TOKEN);
    // what the types say runs: the name's call is sent, the signature's read
    assert.isFalse(Effect.isEffect(at.quote(1n)));
    assert.isFalse(Effect.isEffect(at.quote(1n, 3n)));
    assert.isTrue(Effect.isEffect(at["quote(uint256)"](1n)));
    expectTypeOf(at.quote(1n)).toEqualTypeOf<Call.Write<bigint>>();
    expectTypeOf(at["quote(uint256)"](1n)).toEqualTypeOf<Call.Read<bigint>>();
  });

  it.effect("under a name several share, a rule of the cache alone still reaches the name", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const Views = Abi.parse([
        "function quote(uint256 amountIn) view returns (uint256 amountOut)",
        "function quote(uint256 amountIn, uint256 fee) view returns (uint256 amountOut)",
      ]);
      const Kept = Contract.rules(Views, {
        "quote(uint256)": { cache: { timeToLive: "1 minute" } },
      });
      yield* Effect.all([Kept(TOKEN).quote(2n), Kept(TOKEN)["quote(uint256)"](2n)], {
        concurrency: 1,
      }).pipe(node.provide);
      assert.deepStrictEqual(sent(node), [1]);
    }),
  );

  it("is typed as a read, and refused where it says nothing", () => {
    expectTypeOf(Quoter(TOKEN).quote(1n)).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf(Quoter.quote).toEqualTypeOf<
      Fn.Fn<"quote", [amountIn: bigint], bigint, never, "view", never>
    >();
    expectTypeOf(QuoterV2(TOKEN).quote(1n)).toEqualTypeOf<Call.Write<bigint>>();
    // @ts-expect-error a view has nothing to say about side effects
    Fn.rules(Erc20.balanceOf, { sideEffects: false });
    // @ts-expect-error only false: a function with side effects says nothing
    Contract.rules(QuoterV2, { quote: { sideEffects: true } });
    // @ts-expect-error a payable function sends ether: it is no read
    Fn.rules(Fn.payable()("deposit", { inputs: [] }), { sideEffects: false });
    // @ts-expect-error a read rule on a nonpayable function says it has no side effects first
    Fn.rules(Erc20.transfer, { cache: { timeToLive: 0 } });
    // @ts-expect-error a view has nothing to say about side effects, in a contract too
    Contract.rules(Erc20, { balanceOf: { sideEffects: false, gas: 1n } });
    const then = Fn.nonpayable<[value: bigint]>()("then", { inputs: [Abi.uint256] });
    // a function named then is held under its signature: ruled with Fn.rules, not here
    /* oxlint-disable unicorn/no-thenable */
    // @ts-expect-error under its name
    Contract.rules(Contract.make({ then }), { then: { sideEffects: false } });
    // @ts-expect-error under its signature
    Contract.rules(Contract.make({ then }), { "function then(uint256)": { sideEffects: false } });
    // @ts-expect-error a record given as it is
    Contract.rules({ then }, { then: { sideEffects: false } });
    /* oxlint-enable unicorn/no-thenable */
  });
});

describe("gas, and maxGas on the batching reader", () => {
  it.effect("100 quotes at 500,000 gas leave in one request under the default 50,000,000", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      assert.deepStrictEqual(yield* quotes.pipe(node.provide), amounts);
      assert.deepStrictEqual(sent(node), [100]);
    }),
  );

  it.effect("a lower maxGas cuts them, and the pieces are read at one block", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const capped = (effect: typeof quotes) =>
        Effect.provide(effect, Call.batching({ maxGas: 30_000_000n }));
      assert.deepStrictEqual(yield* capped(quotes).pipe(node.provide), amounts);
      // 60 and 40, pinned to one block first
      assert.deepStrictEqual(sent(node), [60, 40]);
      const [first, second] = callsOf(node).map(({ block }) => block);
      assert.strictEqual(first, second);
      assert.notStrictEqual(first, "latest");
    }),
  );

  it.effect("a call heavier than maxGas leaves alone; one that says none counts 0", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const heavy = Fn.view<[value: bigint]>()("heavy", {
        inputs: [Abi.uint256],
        output: Abi.uint256,
        gas: 2_000_000n,
      });
      const light = Fn.view<[value: bigint]>()("light", {
        inputs: [Abi.uint256],
        output: Abi.uint256,
      });
      const reads = [light(1n), heavy(2n), light(3n), light(4n)].map((data) => data.at(TOKEN));
      yield* Call.all(reads).pipe(
        Effect.provide(Call.batching({ maxGas: 1_000_000n })),
        node.provide,
      );
      assert.deepStrictEqual(sent(node).slice(-3), [1, 1, 2]);
    }),
  );

  it.effect("a weight that is no positive number counts for nothing", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const weighing = (gas: bigint) =>
        Fn.view<[value: bigint]>()("weighing", { inputs: [Abi.uint256], output: Abi.uint256, gas });
      const reads = [30_000_000n, -30_000_000n, 30_000_000n, 30_000_000n].map((gas, index) =>
        weighing(gas)(BigInt(index)).at(TOKEN),
      );
      yield* Call.all(reads).pipe(
        Effect.provide(Call.batching({ maxGas: 40_000_000n })),
        node.provide,
      );
      // the negative one takes back nothing: counted, it let a third in with the first
      assert.deepStrictEqual(sent(node).slice(-3), [2, 1, 1]);
    }),
  );

  it.effect("101 quotes at 500,000 gas on the default reader: 100, then 1", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const more = Array.from({ length: 101 }, (_, index) => BigInt(index + 1));
      yield* Effect.forEach(more, (amountIn) => Quoter(TOKEN).quote(amountIn), {
        concurrency: "unbounded",
      }).pipe(node.provide);
      assert.deepStrictEqual(sent(node), [100, 1]);
    }),
  );

  it.effect("a key no read gave, read through Call.cacheOf, keeps its function's weight", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const keys = yield* Effect.all([
        Call.cacheKey(Quoter(TOKEN).quote(1n)),
        Call.cacheKey(Quoter(TOKEN).quote(2n)),
      ]);
      const answers = yield* Effect.gen(function* () {
        const cache = yield* Call.cacheOf(Quoter.quote);
        return yield* Effect.forEach(keys, (key) => Cache.get(cache, key), {
          concurrency: "unbounded",
        });
      }).pipe(
        Effect.provide(Call.caching({})),
        Effect.provide(Call.batching({ maxGas: 600_000n })),
        node.provide,
      );
      assert.deepStrictEqual(answers, [1n, 2n]);
      // two of 500,000 do not fit 600,000: one request each
      assert.deepStrictEqual(sent(node), [1, 1]);
    }),
  );

  it.effect("Call.direct counts nothing: a request per call", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      yield* quotes.pipe(Effect.provide(Call.direct), node.provide);
      assert.lengthOf(sent(node), 100);
    }),
  );

  it.effect("is not a rule of the cache: a function that says only gas is read past it", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ before: () => Effect.yieldNow });
      const weighed = Fn.view<[value: bigint]>()("weighed", {
        inputs: [Abi.uint256],
        output: Abi.uint256,
        gas: 1n,
      });
      const read = weighed(1n).at(TOKEN);
      yield* Effect.all([read, read], { concurrency: "unbounded" }).pipe(
        Effect.provide(Call.direct),
        node.provide,
      );
      // on a reader that merges nothing itself, not shared on its way: two requests
      assert.lengthOf(sent(node), 2);
      // Fn.rules with gas alone keeps the definition's cache
      const kept = Fn.rules(Erc20.decimals, { gas: 30_000n });
      assert.deepStrictEqual(kept[TypeId].rules.cache, Erc20.decimals[TypeId].rules.cache);
      assert.strictEqual(kept[TypeId].rules.gas, 30_000n);
    }),
  );

  it.effect("is never the gas of the eth_call", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      yield* Quoter(TOKEN).quote(1n).pipe(Effect.provide(Call.direct), node.provide);
      const [request] = node.requests.filter(({ method }) => method === "eth_call");
      assert.notProperty((request!.params as ReadonlyArray<object>)[0], "gas");
      assert.notProperty((request!.params as ReadonlyArray<object>)[0], "weight");
    }),
  );

  it("is refused on a function that writes", () => {
    Fn.view()("f", { inputs: [], gas: 1n });
    // @ts-expect-error a function that writes is not read: it takes no gas to count
    Fn.nonpayable()("f", { inputs: [], gas: 1n });
  });
});
