/**
 * How long an answer holds: `cache` on a definition, `Fn.rules` and `Contract.rules`, the read
 * options `fresh` and `cache`, and the program's `Call.caching`, `Call.rule`, `Call.cacheOf`,
 * `Call.cacheKey`, `Call.forget`. The tabs of the design "Calls as effects", sections rules, cases, kept and
 * config, as written, in a program that emits its declarations; then what is refused, and
 * generic wrappers of each.
 */
import {
  Abi,
  AbiError,
  Address,
  Block,
  Call,
  Contract,
  Erc20,
  Erc4626,
  Err,
  Fn,
  type Hex,
  Revert,
  Transport,
  Tx,
  type _,
} from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { BigDecimal, Cache, Duration, Effect, Exit, Layer, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { Redis } from "effect/persistence/Redis";
import { expectType, type Same } from "../assert.js";

declare const USDC: Address.Address;
declare const WETH: Address.Address;
declare const MKR: Address.Address;
declare const MORPHO: Address.Address;
declare const FACTORY: Address.Address;
declare const FEED: Address.Address;
declare const VAULT: Address.Address;
declare const URL: string;
declare const me: Address.Address;
declare const users: ReadonlyArray<Address.Address>;
declare const show: (amount: bigint, decimals: number) => string;
/** The node of the program: its transport and its reader. */
declare const Node: Layer.Layer<Transport.Transport | Call.Reader>;
/** Text in 32 bytes, as MKR and SAI answer `symbol`. */
declare const text32: Abi.Type<string>;

// === rules: Erc20.ts ===========================================================================
// standards/Erc20.ts: what never changes says so.
export const decimals = Fn.view()("decimals", {
  inputs: [],
  output: Abi.uint8,
  cache: { timeToLive: "Infinity" },
});

// A string, else text in 32 bytes: MKR and SAI answer that way.
export const symbol = Fn.view()("symbol", {
  inputs: [],
  output: Abi.oneOf(Abi.string, text32),
  cache: { timeToLive: "Infinity" },
});
export const symbol32 = Fn.view()("symbol", { inputs: [], output: text32 });

// It says nothing: merged on its block, and kept no longer.
export const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [Abi.address],
  output: Abi.uint256,
});

// === rules: by-answer.ts =======================================================================
// Decided by the answer: a pool, once made, is there for good.
// No pool yet: not kept, since one can be made at any block.
export const Factory = Contract.make({
  getPool: Fn.view<[tokenA: _, tokenB: _, fee: _]>()("getPool", {
    inputs: [Abi.address, Abi.address, Abi.uint24],
    output: Abi.address,
    cache: {
      timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value !== Address.zero ? "Infinity" : 0),
    },
  }),
});

// With arguments, each is its own key: the params of a Morpho Blue market
// never change, and there is one answer per id. Its state says nothing.
export const Morpho = Contract.make({
  idToMarketParams: Fn.view<[id: _]>()("idToMarketParams", {
    inputs: [Abi.bytes32],
    outputs: {
      loanToken: Abi.address,
      collateralToken: Abi.address,
      oracle: Abi.address,
      irm: Abi.address,
      lltv: Abi.uint256,
    },
    cache: {
      // an id with no market answers zeros: not kept
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && exit.value.loanToken !== Address.zero ? "Infinity" : 0,
    },
  }),
  market: Fn.view<[id: _]>()("market", {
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

// === rules: pool.ts ============================================================================
// A contract read off an ABI: the rules by name, checked against it.
export const Pool = Contract.rules(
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

// It is a contract like any other: put at an address.
export const fee = (pool: Address.Address) => Pool(pool).fee();

// @ts-expect-error the pool has no `decimals`
Contract.rules(Pool, { decimals: { cache: { timeToLive: "Infinity" } } });

// === rules: program.ts =========================================================================
// A staleness the program accepts: a price a minute old is fine here.
export const Feed = Contract.make({
  latestAnswer: Fn.view()("latestAnswer", {
    inputs: [],
    output: Abi.int256,
    cache: { timeToLive: "1 minute", capacity: 100 },
  }),
});

// A standard under the program's rules: the same contract, `allowance` kept a minute.
export const Token = Contract.rules(Erc20, {
  allowance: { cache: { timeToLive: "1 minute" } },
});

// Or one function alone. Its answers are kept apart from those of `Erc20.allowance`.
export const allowance = Fn.rules(Erc20.allowance, { cache: { timeToLive: "1 minute" } });

// === rules: read.ts ============================================================================
export const read = Effect.gen(function* () {
  // A program reads as it does without rules: the reader follows them.
  const usdc = Erc20(USDC);

  const units = yield* usdc.decimals(); // asked once, for good
  const again = yield* usdc.decimals(); // answered from memory: no request

  const ticker = yield* Erc20(MKR).symbol(); // "MKR", from 32 bytes

  const spendable = yield* Token(USDC).allowance(me, MORPHO); // at most a minute old
  const exact = yield* allowance(me, MORPHO).at(USDC); // the function alone
  return { units, again, ticker, spendable, exact };
});
expectType<
  Same<
    Effect.Success<typeof read>,
    { units: number; again: number; ticker: string; spendable: bigint; exact: bigint }
  >
>();
expectType<Same<Effect.Services<typeof read>, Transport.Transport | Call.Reader>>();

// === cases: holders.ts =========================================================================
// 20 holders, each row reading what it shows. The first run asks 22 calls
// in one request, `decimals` and `symbol` once. The next asks the 20 balances.
const row = (user: Address.Address) =>
  Effect.gen(function* () {
    const usdc = Erc20(USDC);
    const [balance, units, ticker] = yield* Call.all([
      usdc.balanceOf(user),
      usdc.decimals(),
      usdc.symbol(),
    ]);
    return `${user}: ${show(balance, units)} ${ticker}`;
  });

export const holders = Effect.forEach(users, row, { concurrency: "unbounded" });
expectType<Same<Effect.Success<typeof holders>, Array<string>>>();

// === cases: uniswap.ts =========================================================================
// Uniswap V3: the pool and its tokens once, then `slot0` alone.
export const price = Effect.gen(function* () {
  const pool = Pool(yield* Factory(FACTORY).getPool(USDC, WETH, 500));
  const [token0, token1, slot0] = yield* Call.all([pool.token0(), pool.token1(), pool.slot0()]);
  const [decimals0, decimals1] = yield* Call.all([
    Erc20(token0).decimals(),
    Erc20(token1).decimals(),
  ]);
  const ratio = BigDecimal.make(slot0.sqrtPriceX96 ** 2n, 0);
  const scale = BigDecimal.make(2n ** 192n, decimals1 - decimals0);
  return BigDecimal.divideUnsafe(ratio, scale); // 2^192 is never zero
});
expectType<Same<Effect.Success<typeof price>, BigDecimal.BigDecimal>>();

// === cases: morpho.ts ==========================================================================
// Morpho Blue: the params once per market id, the state at each read.
export const marketOf = (id: `0x${string}`) =>
  Effect.gen(function* () {
    const morpho = Morpho(MORPHO);
    const [params, state] = yield* Call.all([morpho.idToMarketParams(id), morpho.market(id)]);
    const units = yield* Erc20(params.loanToken).decimals();
    return {
      supplied: show(state.totalSupplyAssets, units),
      borrowed: show(state.totalBorrowAssets, units),
    };
  });

// === cases: erc4626.ts =========================================================================
// An ERC-4626 position: `asset` and the decimals once,
// the shares and their worth each time.
export const position = Effect.gen(function* () {
  const vault = Erc4626(VAULT);
  const [asset, shares] = yield* Call.all([vault.asset(), vault.balanceOf(me)]);
  const [assets, units] = yield* Call.all([vault.convertToAssets(shares), Erc20(asset).decimals()]);
  return show(assets, units);
});
expectType<Same<Effect.Services<typeof position>, Transport.Transport | Call.Reader>>();

// === kept: fresh.ts ============================================================================
// After a write of its own: ask again, and keep that for every reader.
export const approve = (spender: Address.Address, amount: bigint) =>
  Effect.gen(function* () {
    const usdc = Token(USDC);
    yield* usdc.approve(spender, amount).pipe(Tx.send);
    return yield* usdc.allowance(me, spender).pipe(Call.fresh);
  });

// Piped on a program, it holds for every read inside.
export const refreshed = position.pipe(Call.fresh);

// The same word as a key of Call.all.
export const both = Call.all([Token(USDC).allowance(me, MORPHO), Erc20(USDC).balanceOf(me)], {
  fresh: true,
});

// piped, a program is the effect it was
expectType<Same<typeof refreshed, typeof position>>();

// === kept: seed.ts =============================================================================
// The cache is Effect's: what a token list says is put in it, and never asked.
interface Listed {
  readonly address: Address.Address;
  readonly decimals: number;
  readonly symbol: string;
}
declare const list: ReadonlyArray<Listed>;

export const seed = Effect.gen(function* () {
  const units = yield* Call.cacheOf(Erc20.decimals);
  const tickers = yield* Call.cacheOf(Erc20.symbol);
  yield* Effect.forEach(list, (listed) =>
    Effect.gen(function* () {
      const token = Erc20(listed.address);
      // The key of a call: the call itself says it.
      yield* Cache.set(units, yield* Call.cacheKey(token.decimals()), listed.decimals);
      yield* Cache.set(tickers, yield* Call.cacheKey(token.symbol()), listed.symbol);
      // @ts-expect-error the cache of `decimals` holds numbers
      yield* Cache.set(units, yield* Call.cacheKey(token.decimals()), listed.symbol);
    }),
  );
});
expectType<Same<Effect.Services<typeof seed>, Transport.Transport>>();

// === kept: forget.ts ===========================================================================
// Or dropped, or counted.
export const forget = Effect.gen(function* () {
  const allowances = yield* Call.cacheOf(Token.allowance);
  yield* Cache.invalidate(allowances, yield* Call.cacheKey(Token(USDC).allowance(me, MORPHO)));
  return yield* Cache.size(allowances);
});

// === kept: live.ts =============================================================================
// Merged on a block: every read of the page at the head's hash, so a read
// made twice at one block, in two waves, is asked once.
// At the next head, the reads start over.
const page = Effect.all([holders, price], { concurrency: "unbounded" });

export const live = Block.watch.pipe(
  Stream.mapEffect((head) => page.pipe(Call.block({ blockHash: head.hash }))),
);

// === config: program.ts ========================================================================
// For every function and for some: a bigger memory, and the program's own rule for three.
export const Configured = Layer.merge(
  Node,
  Call.caching({
    capacity: 10_000,
    functions: [
      Call.rule(Erc20.symbol, { timeToLive: "1 day" }),
      Call.rule(Pool.slot0, { capacity: 50 }),
      Call.rule(Erc20.balanceOf, false),
    ],
  }),
);
expectType<Same<typeof Configured, Layer.Layer<Transport.Transport | Call.Reader>>>();

// The rules hold on any reader: the cache sits in front of how a request leaves.
const Lean = Transport.bare(mainnet.pipe(Transport.http(URL))).pipe(
  Layer.provide(FetchHttpClient.layer),
);
export const Direct = Layer.mergeAll(Lean, Call.direct, Call.caching({ capacity: 200 }));

// The batching reader counts gas: see `gas` on a definition.
export const Capped = Layer.merge(Lean, Call.batching({ maxGas: 30_000_000n }));

// === config: tests.ts ==========================================================================
// Tests that redeploy at one address: nothing kept.
export const Tests = Layer.merge(Node, Call.caching(false));

// A fork that says it is mainnet: its answers apart from those of the real chain.
export const Fork = Layer.merge(Node, Call.caching({ shared: false }));

// === config: store.ts ==========================================================================
/** A key-value store of the platform: Cloudflare KV here. */
interface Kv {
  readonly get: (key: string) => Promise<string | null>;
  readonly put: (
    key: string,
    value: string,
    options?: { readonly expirationTtl?: number },
  ) => Promise<void>;
}
declare const kv: Kv;

// Kept across restarts, as long as each rule says. KV expires nothing sooner than 60 s.
const Persistent = Effect.succeed<Call.Store>({
  get: (key) => Effect.tryPromise(() => kv.get(key)),
  set: (key, value, timeToLive) =>
    Effect.tryPromise(() =>
      kv.put(
        key,
        value,
        Duration.isFinite(timeToLive)
          ? { expirationTtl: Math.max(60, Duration.toSeconds(timeToLive)) }
          : {},
      ),
    ),
});

export const Persisted = Layer.merge(
  Node,
  Call.caching({
    store: Persistent,
    // a price a minute old is worth no round trip to KV
    functions: [Call.rule(Feed.latestAnswer, { store: false })],
  }),
);
expectType<Same<typeof Persisted, Layer.Layer<Transport.Transport | Call.Reader>>>();

// === config: redis.ts ==========================================================================
// A store that is a service of the program, shared by its processes. What it needs, the layer needs.
export const Shared = Call.caching({
  store: Effect.map(Redis, (redis): Call.Store => ({
    get: (key) => redis.send<string | null>("GET", key),
    set: (key, value, timeToLive) =>
      Duration.isFinite(timeToLive)
        ? redis.send("SET", key, value, "PX", `${Math.ceil(Duration.toMillis(timeToLive))}`)
        : redis.send("SET", key, value),
  })),
});
expectType<Same<typeof Shared, Layer.Layer<never, never, Redis>>>();

// === config: table.ts ==========================================================================
// The KeyValueStore of Effect, as it is or under a prefix.
export const Kept = Call.caching({ store: KeyValueStore.KeyValueStore });
expectType<Same<typeof Kept, Layer.Layer<never, never, KeyValueStore.KeyValueStore>>>();
export const KeptApart = Call.caching({
  store: Effect.map(KeyValueStore.KeyValueStore, KeyValueStore.prefix("fork:")),
});
expectType<Same<typeof KeptApart, Layer.Layer<never, never, KeyValueStore.KeyValueStore>>>();

// === config: read.ts ===========================================================================
// One read past the cache: asked, and kept nowhere.
export const now = Erc20(USDC).balanceOf(me).pipe(Call.uncached);

// A read has no time to live of its own. A chart that takes a price ten
// minutes old reads a contract of its own, with a cache of its own:
// the trade screen keeps its minute.
const Chart = Contract.rules(Feed, {
  latestAnswer: { cache: { timeToLive: "10 minutes" } },
});
export const chart = Chart(FEED).latestAnswer();

// === what is refused ===========================================================================
Fn.view()("decimals", {
  inputs: [],
  output: Abi.uint8,
  // @ts-expect-error the rule is given the answer of the function: a number, not a bigint
  cache: { timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value === 0n ? 0 : "Infinity") },
});

Fn.view()("decimals", {
  inputs: [],
  output: Abi.uint8,
  // @ts-expect-error a time to live is a duration
  cache: { timeToLive: "forever" },
});

// A function's rule is given its own answer: a bigint here, and not a string.
Fn.rules(Erc20.allowance, {
  cache: { timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value === 0n ? 0 : 1) },
});
Fn.rules(Erc20.allowance, {
  // @ts-expect-error a function's rule is given its own answer: a bigint, not a string
  cache: { timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value === "" ? 0 : 1) },
});

// A rule of the program is given the function's answer: a string here, and not a bigint.
Call.rule(Erc20.symbol, {
  timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value === "" ? 0 : 1),
});
Call.rule(Erc20.symbol, {
  // @ts-expect-error a rule of the program is given the function's answer: a string here
  timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value === 1n ? 0 : 1),
});

// A function that writes keeps nothing: `cache` is refused on it, in each place.
Fn.nonpayable<[to: _, amount: _]>()("transfer", {
  inputs: [Abi.address, Abi.uint256],
  output: Abi.bool,
  // @ts-expect-error a function that writes takes no read rule
  cache: { timeToLive: "1 minute" },
});
Fn.payable()("deposit", {
  inputs: [],
  outputs: {},
  // @ts-expect-error a function that writes takes no read rule
  cache: { timeToLive: "1 minute" },
});
// @ts-expect-error a function that writes takes no read rule
Fn.rules(Erc20.transfer, { cache: { timeToLive: "1 minute" } });
// @ts-expect-error a function that writes takes no read rule
Contract.rules(Erc20, { transfer: { cache: { timeToLive: "1 minute" } } });

// The program's rules, for functions of different answers, in one list.
export const listed: ReadonlyArray<Call.Rule> = [
  Call.rule(Erc20.symbol, { timeToLive: (exit) => (Exit.isSuccess(exit) ? "1 day" : 0) }),
  Call.rule(Erc20.decimals, { capacity: 10 }),
  Call.rule(Morpho.idToMarketParams, false),
];

// a get reads what is not kept: it needs the transport and the reader, and fails with what
// the memory holds, a revert undecoded
export const got = Effect.flatMap(Call.cacheOf(Erc20.decimals), (units) => Cache.get(units, "key"));
expectType<
  Same<
    typeof got,
    Effect.Effect<
      number,
      Revert.Unknown | AbiError.AbiError | Transport.Error,
      Transport.Transport | Call.Reader
    >
  >
>();

// so an error the contract declares never comes out of it
class Paused extends Err.make("Paused", {}) {}
const Guarded = Contract.make({ decimals, Paused });
export const caught = Effect.flatMap(Call.cacheOf(Guarded.decimals), (units) =>
  Cache.get(units, "key").pipe(
    // @ts-expect-error a kept revert is undecoded: no `Paused` comes out of the cache
    Effect.catchTag("Paused", () => Effect.succeed(0)),
  ),
);

export const key = Call.cacheKey(Erc20(USDC).decimals(), { block: 12n });
expectType<Same<Effect.Services<typeof key>, never>>();

// === generic wrappers: what a library of the program's own exports ============================
// Every parameter of the function generic, the rule looking at its answer.
export const ruledAny = <
  Name extends string,
  Args extends ReadonlyArray<unknown>,
  A,
  E,
  M extends Fn.Reading,
  T,
>(
  fn: Fn.Fn<Name, Args, A, E, M, T>,
) =>
  Fn.rules(fn, {
    cache: { timeToLive: (exit) => (Exit.isSuccess(exit) ? "1 minute" : 0) },
  });
export const ruledFor = <A, E, F>(fn: Fn.Fn<string, any, A, E, "view", F>) =>
  Fn.rules(fn, { cache: { timeToLive: "1 minute" } });
export const ruledByAnswer = <F>(fn: Fn.Fn<"count", [], bigint, never, "view", F>) =>
  Fn.rules(fn, {
    cache: { timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value > 0n ? "Infinity" : 0) },
  });
export const ruleFor = <A, E, F>(fn: Fn.Fn<string, any, A, E, "view" | "pure", F>) =>
  Call.rule(fn, { timeToLive: (exit) => (Exit.isSuccess(exit) ? "1 hour" : 0) });
export const cacheFor = <A, E, F>(fn: Fn.Fn<string, any, A, E, "view", F>) => Call.cacheOf(fn);
export const keyFor = <A, E, F>(call: Call.View<A, E, F>) => Call.cacheKey(call, { block: "safe" });
export const forgetFor = <A, E, F>(call: Call.View<A, E, F>) => Call.forget(call);
export const forgotten = Call.forget(Erc20(USDC).balanceOf(me), { block: "safe" });
expectType<Same<typeof forgotten, Effect.Effect<void, AbiError.AbiError, Transport.Transport>>>();
export const cachingWith = <E, R>(store: Effect.Effect<Call.Store, E, R>) =>
  Call.caching({ store, capacity: 10 });
// A contract whose functions are not known takes no rule by name: only `{}`.
export const contractRuled = <const C extends Contract.Any>(contract: C) =>
  Contract.rules(contract, {});
export const definedWith = <T extends Hex.Hex>(name: T) =>
  Fn.view()(name, {
    inputs: [],
    output: Abi.uint256,
    cache: { timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value > 0n ? "Infinity" : 0) },
  });
export const freshFor = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Call.fresh, Call.uncached);

// each emitted on its own: none of them is `any`
expectType<
  Same<
    ReturnType<typeof ruledAny<"count", [], bigint, never, "view", never>>,
    Fn.Fn<"count", [], bigint, never, "view", never>
  >
>();
expectType<
  Same<
    ReturnType<typeof cacheFor<bigint, never, never>>["pipe"],
    Effect.Effect<
      Cache.Cache<
        string,
        bigint,
        Revert.Unknown | AbiError.AbiError | Transport.Error,
        Transport.Transport | Call.Reader
      >,
      never,
      Transport.Transport
    >["pipe"]
  >
>();
expectType<Same<ReturnType<typeof cachingWith<"e", "r">>, Layer.Layer<never, "e", "r">>>();
expectType<Same<ReturnType<typeof ruleFor<bigint, never, never>>, Call.Rule>>();
