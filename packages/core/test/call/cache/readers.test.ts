import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Layer, Result } from "effect";
import { encodeAbiParameters, toFunctionSelector } from "viem";
import {
  Abi,
  Address,
  Call,
  Contract,
  Erc20,
  Erc4626,
  Fn,
  type Hex,
  Transport,
} from "../../../src/index.ts";
import { callsOf } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";
import { TOKEN } from "../reads.ts";

type Node = ReturnType<typeof FakeNode.make>;

/** The calls each `eth_call` the node got carried: an aggregate's, or 1 for a call of its own. */
const sent = (node: Node) => callsOf(node).map(({ calls }) => calls?.length ?? 1);

/** A function whose rule keeps nothing: it has a memory, which shares the reads on their way. */
const echo = Fn.view<[value: bigint]>()("echo", {
  inputs: [Abi.uint256],
  outputs: Abi.uint256,
  cache: { timeToLive: 0 },
});
const forever = Fn.view<[value: bigint]>()("echo", {
  inputs: [Abi.uint256],
  outputs: Abi.uint256,
  cache: { timeToLive: "Infinity" },
});

/**
 * A `Call.all` of five calls, two of them kept and one already on its way: what the table of
 * the readers counts. `J` is on its way, `K1` and `K2` were read before, `A` and `B` are new.
 */
const fiveCalls = Effect.gen(function* () {
  const [k1, k2] = [forever(1n).at(TOKEN), forever(2n).at(TOKEN)];
  yield* Effect.all([k1, k2], { concurrency: 1 });
  const j = echo(3n).at(TOKEN);
  const [, all] = yield* Effect.all(
    [j, Call.all([j, echo(4n).at(TOKEN), echo(5n).at(TOKEN), k1, k2])],
    { concurrency: "unbounded" },
  );
  return all;
});

/** A reader of the program's own, counting what it is given: it takes its time to answer. */
const own = (many: boolean) => {
  const given = { call: 0, callMany: [] as Array<number> };
  const answer = (request: Call.Request) => `0x${request.data.slice(-64)}` as Hex.Hex;
  const how: Parameters<typeof Call.reader>[0] = {
    call: (request) =>
      Effect.andThen(Effect.yieldNow, () => {
        given.call++;
        return Effect.succeed(answer(request));
      }),
    ...(many && {
      callMany: (requests) =>
        Effect.andThen(Effect.yieldNow, () => {
          given.callMany.push(requests.length);
          return Effect.succeed(requests.map((request) => Result.succeed(answer(request))));
        }),
    }),
  };
  // one transport for every run: the memory is the transport's
  const transport = Transport.Transport.of({
    request: (method) => Effect.die(`a reader of its own asks no node: ${method} was called`),
  });
  const layer = Layer.merge(Call.reader(how), Layer.succeed(Transport.Transport)(transport));
  return { given, layer };
};

describe("Call.all of N calls, k kept, m on their way: the table of the readers", () => {
  it.effect(
    "batching: one request, shared with the wave, of N − k − m calls and the read on its way",
    () =>
      Effect.gen(function* () {
        const node = FakeNode.make();
        assert.deepStrictEqual(yield* fiveCalls.pipe(node.provide), [3n, 4n, 5n, 1n, 2n]);
        // the two read before, one at a time, then the read on its way with the two new calls,
        // in one request
        assert.deepStrictEqual(sent(node), [1, 1, 3]);
      }),
  );

  it.effect("Call.direct: N − k − m requests, and the read on its way", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ before: () => Effect.yieldNow });
      assert.deepStrictEqual(yield* fiveCalls.pipe(Effect.provide(Call.direct), node.provide), [
        3n,
        4n,
        5n,
        1n,
        2n,
      ]);
      assert.strictEqual(node.count("eth_call"), 2 + 3);
    }),
  );

  it.effect("a reader of its own with callMany: one call of it for the N − k − m", () =>
    Effect.gen(function* () {
      const { given, layer } = own(true);
      assert.deepStrictEqual(yield* fiveCalls.pipe(Effect.provide(layer)), [3n, 4n, 5n, 1n, 2n]);
      // the two read before, one at a time, and the read on its way
      assert.strictEqual(given.call, 2 + 1);
      assert.deepStrictEqual(given.callMany, [2]);
    }),
  );

  it.effect("a reader of its own without: N − k − m calls of call", () =>
    Effect.gen(function* () {
      const { given, layer } = own(false);
      assert.deepStrictEqual(yield* fiveCalls.pipe(Effect.provide(layer)), [3n, 4n, 5n, 1n, 2n]);
      assert.strictEqual(given.call, 2 + 1 + 2);
    }),
  );

  it.effect("all kept: no request, and callMany is not called", () =>
    Effect.gen(function* () {
      const { given, layer } = own(true);
      const both = Call.all([forever(1n).at(TOKEN), forever(2n).at(TOKEN)]);
      yield* both.pipe(Effect.provide(layer));
      yield* both.pipe(Effect.provide(layer));
      assert.deepStrictEqual(given.callMany, [2]);
    }),
  );
});

// The cases of the page: the calls a later run asks, on the fake node.

/** An address as a word. */
const addressWord = (address: Address.Address): Hex.Hex =>
  `0x${address.slice(2).padStart(64, "0")}`;

const words = (...values: ReadonlyArray<Hex.Hex>): Hex.Hex =>
  `0x${values.map((value) => value.slice(2)).join("")}`;

const addressAt = (index: number) => `0x${index.toString(16).padStart(40, "0")}` as Address.Address;

const USDC = addressAt(0xa0);
const WETH = addressAt(0xa1);
const FACTORY = addressAt(0xa2);
const POOL = addressAt(0xa3);
const MORPHO = addressAt(0xa4);
const VAULT = addressAt(0xa5);
const LOAN = USDC;

/** What the contracts of the cases answer, by selector. */
const answers: Record<string, Hex.Hex> = {
  [toFunctionSelector("balanceOf(address)")]: FakeNode.word(1_000_000n),
  [toFunctionSelector("decimals()")]: FakeNode.word(6n),
  [toFunctionSelector("symbol()")]: encodeAbiParameters([{ type: "string" }], ["USDC"]),
  [toFunctionSelector("getPool(address,address,uint24)")]: addressWord(POOL),
  [toFunctionSelector("token0()")]: addressWord(USDC),
  [toFunctionSelector("token1()")]: addressWord(WETH),
  [toFunctionSelector("fee()")]: FakeNode.word(500n),
  [toFunctionSelector("slot0()")]: words(
    FakeNode.word(2n ** 96n),
    ...Array.from({ length: 6 }, () => FakeNode.word(0n)),
  ),
  [toFunctionSelector("idToMarketParams(bytes32)")]: words(
    addressWord(LOAN),
    addressWord(WETH),
    addressWord(addressAt(1)),
    addressWord(addressAt(2)),
    FakeNode.word(86n * 10n ** 16n),
  ),
  [toFunctionSelector("market(bytes32)")]: words(
    ...Array.from({ length: 6 }, (_, index) => FakeNode.word(BigInt(index + 1))),
  ),
  [toFunctionSelector("asset()")]: addressWord(USDC),
  [toFunctionSelector("convertToAssets(uint256)")]: FakeNode.word(2_000_000n),
};

const node = () =>
  FakeNode.make({ contract: ({ data }) => answers[data.slice(0, 10)] ?? FakeNode.word(0n) });

/** A first run, then a later one: the calls each request of the later run carries. */
const runs = <A, E>(program: Effect.Effect<A, E, Call.Reader | Transport.Transport>) =>
  Effect.gen(function* () {
    const fake = node();
    yield* program.pipe(fake.provide);
    const first = sent(fake);
    yield* program.pipe(fake.provide);
    return { first, later: sent(fake).slice(first.length) };
  });

const users = Array.from({ length: 20 }, (_, index) => addressAt(0x1000 + index));

const Factory = Contract.make({
  getPool: Fn.view<[tokenA: Address.Address, tokenB: Address.Address, fee: number]>()("getPool", {
    inputs: [Abi.address, Abi.address, Abi.uint24],
    outputs: Abi.address,
    cache: {
      timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value !== Address.zero ? "Infinity" : 0),
    },
  }),
});

const Pool = Contract.rules(
  Abi.parse([
    "function token0() view returns (address)",
    "function token1() view returns (address)",
    "function fee() view returns (uint24)",
    "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  ]),
  {
    token0: { cache: { timeToLive: "Infinity" } },
    token1: { cache: { timeToLive: "Infinity" } },
    fee: { cache: { timeToLive: "Infinity" } },
  },
);

const Morpho = Contract.make({
  idToMarketParams: Fn.view<[id: Hex.Hex]>()("idToMarketParams", {
    inputs: [Abi.bytes32],
    outputs: {
      loanToken: Abi.address,
      collateralToken: Abi.address,
      oracle: Abi.address,
      irm: Abi.address,
      lltv: Abi.uint256,
    },
    cache: {
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && exit.value.loanToken !== Address.zero ? "Infinity" : 0,
    },
  }),
  market: Fn.view<[id: Hex.Hex]>()("market", {
    inputs: [Abi.bytes32],
    outputs: {
      totalSupplyAssets: Abi.uint128,
      totalSupplyShares: Abi.uint128,
      totalBorrowAssets: Abi.uint128,
      totalBorrowShares: Abi.uint128,
      lastUpdate: Abi.uint128,
      fee: Abi.uint128,
    },
  }),
});

describe("the cases of the page", () => {
  it.effect("20 holders, each row a Call.all: 22 calls in 1 request, then 20 in 1", () =>
    Effect.gen(function* () {
      const row = (user: Address.Address) => {
        const usdc = Erc20(USDC);
        return Call.all([usdc.balanceOf(user), usdc.decimals(), usdc.symbol()]);
      };
      const holders = Effect.forEach(users, row, { concurrency: "unbounded" });
      const { first, later } = yield* runs(holders);
      assert.deepStrictEqual(first, [22]);
      assert.deepStrictEqual(later, [20]);
    }),
  );

  it.effect("Uniswap V3 price: 6 calls in 3 requests, then slot0 alone", () =>
    Effect.gen(function* () {
      const price = Effect.gen(function* () {
        const pool = Pool(yield* Factory(FACTORY).getPool(USDC, WETH, 500));
        const [token0, token1, slot0] = yield* Call.all([
          pool.token0(),
          pool.token1(),
          pool.slot0(),
        ]);
        const [decimals0, decimals1] = yield* Call.all([
          Erc20(token0).decimals(),
          Erc20(token1).decimals(),
        ]);
        return [slot0.sqrtPriceX96, decimals0, decimals1] as const;
      });
      const { first, later } = yield* runs(price);
      assert.deepStrictEqual(first, [1, 3, 2]);
      assert.deepStrictEqual(later, [1]);
    }),
  );

  it.effect("Morpho Blue market: 3 calls in 2 requests, then market(id) alone", () =>
    Effect.gen(function* () {
      const id = `0x${"11".repeat(32)}` as Hex.Hex;
      const marketOf = Effect.gen(function* () {
        const morpho = Morpho(MORPHO);
        const [params, state] = yield* Call.all([morpho.idToMarketParams(id), morpho.market(id)]);
        const units = yield* Erc20(params.loanToken).decimals();
        return [state.totalSupplyAssets, units] as const;
      });
      const { first, later } = yield* runs(marketOf);
      assert.deepStrictEqual(first, [2, 1]);
      assert.deepStrictEqual(later, [1]);
    }),
  );

  it.effect("ERC-4626 position: 4 calls in 2 requests, then 2 in 2", () =>
    Effect.gen(function* () {
      const me = addressAt(0xbeef);
      const position = Effect.gen(function* () {
        const vault = Erc4626(VAULT);
        const [asset, shares] = yield* Call.all([vault.asset(), vault.balanceOf(me)]);
        const [assets, units] = yield* Call.all([
          vault.convertToAssets(shares),
          Erc20(asset).decimals(),
        ]);
        return [assets, units] as const;
      });
      const { first, later } = yield* runs(position);
      assert.deepStrictEqual(first, [2, 2]);
      assert.deepStrictEqual(later, [1, 1]);
    }),
  );
});
