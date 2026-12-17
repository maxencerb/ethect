/**
 * What a definition can say beyond how long an answer holds: `sideEffects: false` and `gas` in
 * `Fn.rules` and `Contract.rules`, `gas` on a definer, `maxGas` on `Call.batching`,
 * `Fn.optional`, `Abi.oneOf` and `Fn.firstOf`. The tabs of the design "Calls as effects",
 * sections beyond and shapes, as written, in a program that emits its declarations; then what
 * is refused, and generic wrappers of each.
 */
import { Abi, type Address, Call, Contract, Erc20, Fn, Transport, Tx, type _ } from "@ethect/core";
import { BigDecimal, Effect, Exit, Layer, Option, Result } from "effect";
import { expectType, type Same } from "../assert.js";

declare const QUOTER: Address.Address;
declare const WETH: Address.Address;
declare const USDC: Address.Address;
declare const MKR: Address.Address;
declare const FEED: Address.Address;
/** A price from somewhere else: a pool, say. */
declare const price: Effect.Effect<BigDecimal.BigDecimal, Error, Transport.Transport>;

// === beyond: quoter.ts =========================================================================
// No side effects: QuoterV2 is nonpayable in its ABI, since it swaps and
// reverts to give the result. `gas` bounds one quote: a request holds as
// many as the reader's `maxGas` does, 50,000,000 by default.
export const Quoter = Contract.rules(
  Abi.parse([
    "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
  ]),
  { quoteExactInputSingle: { sideEffects: false, gas: 500_000n } },
);

// Said so, its call is a read: an effect, batched, merged and kept like a view's.
declare const amounts: ReadonlyArray<bigint>;
export const quotes = Effect.forEach(
  amounts,
  (amountIn) =>
    Quoter(QUOTER).quoteExactInputSingle({
      tokenIn: WETH,
      tokenOut: USDC,
      amountIn,
      fee: 500,
      sqrtPriceLimitX96: 0n,
    }),
  { concurrency: "unbounded" },
);
expectType<Same<Effect.Services<typeof quotes>, Transport.Transport | Call.Reader>>();

// === beyond: refused.ts ========================================================================
const Unruled = Abi.parse([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);
const params = { tokenIn: WETH, tokenOut: USDC, amountIn: 1n, fee: 500, sqrtPriceLimitX96: 0n };

// @ts-expect-error without the rule it is nonpayable: its call is sent, it is no effect
export const refused = Effect.runPromise(Unruled(QUOTER).quoteExactInputSingle(params));

// @ts-expect-error a view has nothing to say about side effects
Fn.rules(Erc20.balanceOf, { sideEffects: false });

// === beyond: symbol.ts =========================================================================
// EIP-20 says `name`, `symbol` and `decimals` may be missing. `None` is kept
// for an hour only: an address with no code yet answers nothing too.
export const symbolOf = Fn.rules(Fn.optional(Erc20.symbol), {
  cache: {
    timeToLive: (exit) =>
      Exit.isSuccess(exit) && Option.isSome(exit.value) ? "Infinity" : "1 hour",
  },
});

// A function alone, at an address: the symbol, or the address when there is none.
export const label = (token: Address.Address) =>
  symbolOf()
    .at(token)
    .pipe(Effect.map(Option.getOrElse(() => token)));
expectType<Same<Effect.Success<ReturnType<typeof label>>, string>>();

// === shapes: symbol.ts =========================================================================
// Several shapes, one function: `symbol` in Erc20 decodes both.
// A program reads any token one way.
export const symbols = Call.all([
  Erc20(USDC).symbol(), // a string: "USDC"
  Erc20(MKR).symbol(), // 32 bytes: "MKR"
]);
expectType<Same<Effect.Success<typeof symbols>, readonly [string, string]>>();

// === shapes: underlying.ts =====================================================================
// Several functions, one information: the asset under a wrapper.
const asset = Fn.view()("asset", { inputs: [], output: Abi.address }); // ERC-4626
const underlying = Fn.view()("underlying", { inputs: [], output: Abi.address }); // Compound
const UNDERLYING_ASSET_ADDRESS = Fn.view()("UNDERLYING_ASSET_ADDRESS", {
  inputs: [],
  output: Abi.address,
}); // Aave
const token = Fn.view()("token", { inputs: [], output: Abi.address }); // Yearn v2

export const underlyingOf = Fn.firstOf([asset, underlying, UNDERLYING_ASSET_ADDRESS, token], {
  cache: { timeToLive: "Infinity" },
});

// Called like one function, and put at an address like one.
export const unwrap = (wrapper: Address.Address) => underlyingOf().at(wrapper);
expectType<Same<Effect.Success<ReturnType<typeof unwrap>>, Address.Address>>();

// @ts-expect-error the functions take the same arguments
Fn.firstOf([asset, Erc20.balanceOf]);
// @ts-expect-error both ways: a later function takes no more than the first
Fn.firstOf([Erc20.balanceOf, Erc20.totalSupply]);

// === shapes: in-the-open.ts ====================================================================
// Without it, in the open: every read asks the four,
// and the reverts are never kept.
export const unwrapInTheOpen = (wrapper: Address.Address) =>
  Effect.gen(function* () {
    const answers = yield* Call.all(
      [asset, underlying, UNDERLYING_ASSET_ADDRESS, token].map((fn) => fn().at(wrapper)),
      { mode: "result" },
    );
    const found = answers.find(Result.isSuccess);
    return found === undefined ? Option.none() : Option.some(found.success);
  });

// === shapes: price.ts ==========================================================================
export const Feed = Contract.make({
  latestAnswer: Fn.view()("latestAnswer", { inputs: [], output: Abi.int256 }),
});
// Different contracts, different reads: Effect's own, in turn.
const fromFeed = Feed(FEED)
  .latestAnswer()
  .pipe(Effect.map((answer) => BigDecimal.make(answer, 8)));

export const ethUsd = Effect.firstSuccessOf([fromFeed, price]);

// === what else is said, and refused ============================================================
// `gas` on a definer, and on the program's reader.
export const quote = Fn.view<[amountIn: _]>()("quote", {
  inputs: [Abi.uint256],
  output: Abi.uint256,
  gas: 500_000n,
});
export const Reader = Call.batching({ maxGas: 30_000_000n });
expectType<Same<typeof Reader, Layer.Layer<Call.Reader>>>();

// The rule of a nonpayable function, alone: a view from then on, in a request of others.
export const quoteOf = Fn.rules(Unruled.quoteExactInputSingle, { sideEffects: false });
expectType<Same<ReturnType<typeof quoteOf>["fn"]["mutability"], "view">>();
export const quoteThenWrap = Call.all([quoteOf(params).at(QUOTER), unwrap(QUOTER)]);

Fn.nonpayable<[amountIn: _]>()("swap", {
  inputs: [Abi.uint256],
  output: Abi.uint256,
  // @ts-expect-error a function that writes says its gas when it is sent
  gas: 500_000n,
});
// @ts-expect-error a payable function has side effects: it takes value
Fn.rules(Fn.payable()("deposit", { inputs: [] }), { sideEffects: false });
// @ts-expect-error `sideEffects` says only `false`
Fn.rules(Unruled.quoteExactInputSingle, { sideEffects: true });
// @ts-expect-error a nonpayable function without `sideEffects: false` takes no read rule
Fn.rules(Unruled.quoteExactInputSingle, { gas: 500_000n });
// @ts-expect-error a contract's function that writes, the same
Contract.rules(Unruled, { quoteExactInputSingle: { gas: 500_000n } });
// @ts-expect-error a function not said stays a write
Contract.rules(Unruled, {})(QUOTER).quoteExactInputSingle(params).pipe(Effect.asVoid);
// the call it is, sent
export const sent = Tx.send(Unruled(QUOTER).quoteExactInputSingle(params));

// The types of Abi.oneOf take the same room: that is said when it is made, as its value.
export const text = Abi.oneOf(Abi.string, Abi.bytes32);
expectType<Same<typeof text, Abi.Type<string | `0x${string}`>>>();

// === generic wrappers: what a library of the program's own exports ============================
// A nonpayable function of any shape, read.
export const withoutSideEffects = <
  Name extends string,
  Args extends ReadonlyArray<unknown>,
  A,
  E,
  T,
>(
  fn: Fn.Fn<Name, Args, A, E, "nonpayable", T>,
) => Fn.rules(fn, { sideEffects: false, gas: 500_000n });
// A contract of one nonpayable function, its answer generic, read.
export const quoterOf = <A>(output: Abi.Type<A>) =>
  Contract.rules(
    Contract.make({
      quote: Fn.nonpayable<[amountIn: _]>()("quote", { inputs: [Abi.uint256], output }),
      swap: Fn.nonpayable<[amountIn: _]>()("swap", { inputs: [Abi.uint256], output }),
    }),
    { quote: { sideEffects: false, gas: 500_000n } },
  );
export const optionalOf = <
  Name extends string,
  Args extends ReadonlyArray<unknown>,
  A,
  E,
  M extends Fn.Reading,
  T,
>(
  fn: Fn.Fn<Name, Args, A, E, M, T>,
) => Fn.optional(fn);
export const firstOfTwo = <A, B, E, F>(
  first: Fn.Fn<"first", [], A, E, "view", F>,
  second: Fn.Fn<"second", [], B, E, "view", F>,
) => Fn.firstOf([first, second], { ask: "inTurn" });
export const oneOfTwo = <A, B>(first: Abi.Type<A>, second: Abi.Type<B>) => Abi.oneOf(first, second);
export const weighed = (maxGas: bigint) => Call.batching({ maxGas });
// A function that reads, of any mutability that reads, kept a minute.
export const keptAMinute = <
  Name extends string,
  Args extends ReadonlyArray<unknown>,
  A,
  E,
  M extends Fn.Reading,
  T,
>(
  fn: Fn.Fn<Name, Args, A, E, M, T>,
) => Fn.rules(fn, { cache: { timeToLive: "1 minute" } });
// Fn.rules passed bare to a function of the program's own: typed by its one signature.
const call2 = <A, B, R>(f: (a: A, b: B) => R, a: A, b: B): R => f(a, b);
const minute: Fn.Cache<bigint, Fn.Failure<never>> = { timeToLive: "1 minute" };
export const bareKept = call2(Fn.rules, Erc20.balanceOf, { cache: minute });
export const bareQuote = call2(Fn.rules, Unruled.quoteExactInputSingle, {
  sideEffects: false as const,
});

// each emitted on its own: none of them is `any`
expectType<
  Same<
    ReturnType<typeof withoutSideEffects<"quote", [bigint], bigint, never, never>>,
    Fn.Fn<"quote", [bigint], bigint, never, "view", never>
  >
>();
declare const quoter: ReturnType<typeof quoterOf<bigint>>;
expectType<Same<ReturnType<ReturnType<typeof quoter>["quote"]>, Call.Read<bigint, never, never>>>();
expectType<
  Same<
    ReturnType<ReturnType<typeof quoter>["swap"]>,
    Call.Write<bigint, never, "nonpayable", never>
  >
>();
expectType<
  Same<
    ReturnType<typeof optionalOf<"symbol", [], string, never, "view", never>>,
    Fn.Fn<"symbol", [], Option.Option<string>, never, "view", never>
  >
>();
expectType<
  Same<
    ReturnType<typeof firstOfTwo<"a", "b", never, never>>,
    Fn.Fn<"first", [], "a" | "b", never, "view", never>
  >
>();
expectType<Same<ReturnType<typeof oneOfTwo<"a", "b">>, Abi.Type<"a" | "b">>>();
expectType<
  Same<
    ReturnType<typeof keptAMinute<"x", [], bigint, never, "pure", never>>,
    Fn.Fn<"x", [], bigint, never, "pure", never>
  >
>();
