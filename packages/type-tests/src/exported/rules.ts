/**
 * How long an answer holds: `cache` on a definition, `Fn.rules` and `Contract.rules`, the read
 * options `fresh` and `cache`, and the program's `Call.caching`, `Call.rule`, `Call.cacheOf`,
 * `Call.keyOf`. The examples of the design "Calls as effects", sections Read rules, in a
 * program that emits its declarations, with generic wrappers of each.
 */
import {
  Abi,
  Address,
  Call,
  Contract,
  Erc20,
  Erc4626,
  Fn,
  type Hex,
  type Transport,
  type _,
} from "@ethect/core";
import { Cache, Context, Duration, Effect, Exit, Layer } from "effect";
import { expectType, type Same } from "../assert.js";

declare const USDC: Address.Address;
declare const MORPHO: Address.Address;
declare const FEED: Address.Address;
declare const me: Address.Address;

// --- rules: a definition says how long its answer holds ---------------------------------------
export const decimals = Fn.view()("decimals", {
  inputs: [],
  output: Abi.uint8,
  cache: { timeToLive: "Infinity" },
});

// Decided by the answer: a pool, once made, is there for good.
export const Factory = Contract.make({
  getPool: Fn.view<[tokenA: _, tokenB: _, fee: _]>()("getPool", {
    inputs: [Abi.address, Abi.address, Abi.uint24],
    output: Abi.address,
    cache: {
      timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value !== Address.zero ? "Infinity" : 0),
    },
  }),
});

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
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && exit.value.loanToken !== Address.zero ? "Infinity" : 0,
    },
  }),
});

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

// A contract read off an ABI: the rules by name, checked against it.
export const Pool = Contract.rules(
  Abi.parse([
    "function token0() view returns (address)",
    "function token1() view returns (address)",
    "function fee() view returns (uint24)",
  ]),
  {
    token0: { cache: { timeToLive: "Infinity" } },
    token1: { cache: { timeToLive: "Infinity" } },
    fee: { cache: { timeToLive: "Infinity" } },
  },
);
export const fee = (pool: Address.Address) => Pool(pool).fee();

// @ts-expect-error the pool has no `decimals`
Contract.rules(Pool, { decimals: { cache: { timeToLive: "Infinity" } } });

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
// Or one function alone, with a memory of its own.
export const allowance = Fn.rules(Erc20.allowance, { cache: { timeToLive: "1 minute" } });

// @ts-expect-error a function's rule is given its own answer: a bigint, not a string
Fn.rules(Erc20.allowance, { cache: { timeToLive: (exit) => (exit.value === "" ? 0 : 1) } });

export const spendable = Token(USDC).allowance(me, MORPHO);
export const exact = allowance(me, MORPHO).at(USDC);
expectType<Same<Effect.Success<typeof spendable>, bigint>>();
expectType<Same<Effect.Success<typeof exact>, bigint>>();

// --- cases: a program reads as it does without rules -------------------------------------------
export const position = Effect.gen(function* () {
  const vault = Erc4626(USDC);
  const [asset, shares] = yield* Call.all([vault.asset(), vault.balanceOf(me)]);
  const [assets, units] = yield* Call.all([vault.convertToAssets(shares), Erc20(asset).decimals()]);
  return [assets, units] as const;
});
expectType<Same<Effect.Success<typeof position>, readonly [bigint, number]>>();
expectType<Same<Effect.Services<typeof position>, Transport.Transport | Call.Reader>>();

// --- kept: ask again, seed, forget -------------------------------------------------------------
export const refreshed = Token(USDC).allowance(me, MORPHO).pipe(Call.fresh);
export const both = Call.all([Token(USDC).allowance(me, MORPHO), Erc20(USDC).balanceOf(me)], {
  fresh: true,
});
export const now = Erc20(USDC).balanceOf(me).pipe(Call.uncached);
export const uncachedAll = Call.all([Erc20(USDC).balanceOf(me)], { cache: false });
// piped, a read is the effect it was, with nothing more to call on it
expectType<
  Same<
    typeof refreshed,
    Effect.Effect<
      Effect.Success<typeof spendable>,
      Effect.Error<typeof spendable>,
      Effect.Services<typeof spendable>
    >
  >
>();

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
      yield* Cache.set(units, yield* Call.keyOf(token.decimals()), listed.decimals);
      yield* Cache.set(tickers, yield* Call.keyOf(token.symbol()), listed.symbol);
      // @ts-expect-error the cache of `decimals` holds numbers
      yield* Cache.set(units, yield* Call.keyOf(token.decimals()), listed.symbol);
    }),
  );
});
expectType<Same<Effect.Services<typeof seed>, Transport.Transport>>();

export const forget = Effect.gen(function* () {
  const allowances = yield* Call.cacheOf(Token.allowance);
  yield* Cache.invalidate(allowances, yield* Call.keyOf(Token(USDC).allowance(me, MORPHO)));
  return yield* Cache.size(allowances);
});

// a get reads what is not kept: it needs the transport and the reader, and can fail as a read
export const got = Effect.flatMap(Call.cacheOf(Erc20.decimals), (units) => Cache.get(units, "key"));
expectType<
  Same<
    typeof got,
    Effect.Effect<number, Fn.Failure<never> | Transport.Error, Transport.Transport | Call.Reader>
  >
>();

export const key = Call.keyOf(Erc20(USDC).decimals(), { block: 12n });
expectType<Same<Effect.Services<typeof key>, never>>();

// --- config: for the program, for one function, or for one read --------------------------------
export const Configured = Call.caching({
  capacity: 10_000,
  functions: [
    Call.rule(Erc20.symbol, { timeToLive: "1 day" }),
    Call.rule(Erc20.balanceOf, false),
    Call.rule(Feed.latestAnswer, { capacity: 50, shared: false, store: false }),
  ],
});
expectType<Same<typeof Configured, Layer.Layer<never>>>();

export const Tests = Call.caching(false);
export const Fork = Call.caching({ shared: false });

// @ts-expect-error a rule of the program is given the function's answer: a string here
Call.rule(Erc20.symbol, { timeToLive: (exit) => (exit.value === 1n ? 0 : 1) });

declare const kv: {
  readonly get: (key: string) => Promise<string | null>;
  readonly put: (
    key: string,
    value: string,
    options?: { readonly expirationTtl?: number },
  ) => Promise<void>;
};

const Persistent = Effect.succeed<Call.Store>({
  get: (key) =>
    Effect.map(
      Effect.tryPromise(() => kv.get(key)),
      (value) => value ?? undefined,
    ),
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
export const Persisted = Call.caching({ store: Persistent });
expectType<Same<typeof Persisted, Layer.Layer<never>>>();

class Redis extends Context.Service<
  Redis,
  {
    readonly get: (key: string) => Effect.Effect<string | null>;
    readonly set: (key: string, value: string, seconds?: number) => Effect.Effect<void>;
  }
>()("app/Redis") {}

// what the store needs, the layer needs
export const Shared = Call.caching({
  store: Effect.gen(function* () {
    const redis = yield* Redis;
    const store: Call.Store = {
      get: (key) => Effect.map(redis.get(key), (value) => value ?? undefined),
      set: (key, value, timeToLive) =>
        redis.set(
          key,
          value,
          Duration.isFinite(timeToLive) ? Duration.toSeconds(timeToLive) : undefined,
        ),
    };
    return store;
  }),
});
expectType<Same<typeof Shared, Layer.Layer<never, never, Redis>>>();

export const Chart = Contract.rules(Feed, {
  latestAnswer: { cache: { timeToLive: "10 minutes" } },
});
export const chart = Chart(FEED).latestAnswer();

// --- generic wrappers: what a library of the program's own exports ----------------------------
export const ruledFor = <A, E, F>(fn: Fn.Fn<string, any, A, E, "view", F>) =>
  Fn.rules(fn, { cache: { timeToLive: "1 minute" } });
export const ruleFor = <A, E, F>(fn: Fn.Fn<string, any, A, E, "view" | "pure", F>) =>
  Call.rule(fn, { timeToLive: (exit) => (Exit.isSuccess(exit) ? "1 hour" : 0) });
export const cacheFor = <A, E, F>(fn: Fn.Fn<string, any, A, E, "view", F>) => Call.cacheOf(fn);
export const keyFor = <A, E, F>(call: Call.View<A, E, F>) => Call.keyOf(call, { block: "safe" });
export const cachingWith = <E, R>(store: Effect.Effect<Call.Store, E, R>) =>
  Call.caching({ store, capacity: 10 });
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
    ReturnType<typeof cacheFor<bigint, never, never>>["pipe"],
    Effect.Effect<
      Cache.Cache<
        string,
        bigint,
        Fn.Failure<never> | Transport.Error,
        Transport.Transport | Call.Reader
      >,
      never,
      Transport.Transport
    >["pipe"]
  >
>();
expectType<Same<ReturnType<typeof cachingWith<"e", "r">>, Layer.Layer<never, "e", "r">>>();
expectType<Same<ReturnType<typeof ruleFor<bigint, never, never>>, Call.Rule>>();
