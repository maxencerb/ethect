/**
 * The cache from a server to a browser: `Call.dehydrate`, `Call.recorded`, `Call.hydrate` and
 * `Call.Dehydrated`. The tabs of the design "Calls as effects", section across, as written, in a
 * program that emits its declarations; then what is refused, and generic wrappers of each.
 */
import { type Address, Call, Contract, Erc20, type Hash } from "@ethect/core";
import { BigDecimal, Cache, Effect } from "effect";
import { expectType, type Same } from "../assert.js";
import shipped from "./tokens.json" with { type: "json" };

declare const USDC: Address.Address;
declare const MORPHO: Address.Address;
declare const me: Address.Address;
declare const listed: ReadonlyArray<Address.Address>;

/** 1500000n at 6 decimals is "1.5": the helper of the guide on amounts. */
const show = (units: bigint, decimals: number) =>
  BigDecimal.format(
    BigDecimal.round(BigDecimal.make(units, decimals), { scale: 4, mode: "floor" }),
  );

// A standard under the program's rules: the same contract, `allowance` kept a minute.
export const Token = Contract.rules(Erc20, {
  allowance: { cache: { timeToLive: "1 minute" } },
});

// === across: page.ts ===========================================================================
// One program for the page: the server runs it, and the browser after it.
export const card = (token: Address.Address, spender: Address.Address) =>
  Effect.gen(function* () {
    const erc20 = Token(token);
    const [ticker, units, spendable, balance] = yield* Call.all([
      erc20.symbol(), // kept for good, by the standard
      erc20.decimals(), // kept for good
      erc20.allowance(me, spender), // kept a minute, by the program's rule: a bigint
      erc20.balanceOf(me), // not kept: a bigint
    ]);
    return `<p>${show(balance, units)} ${ticker}, ${show(spendable, units)} to spend</p>`;
  });

// === across: by hand, with the third version ===================================================
// The server names each value it sends. A bigint is no JSON: it goes as text.
export const sendByHand = (token: Address.Address, spender: Address.Address) =>
  Effect.gen(function* () {
    const erc20 = Token(token);
    const [ticker, units, spendable] = yield* Call.all([
      erc20.symbol(),
      erc20.decimals(),
      erc20.allowance(me, spender),
    ]);
    return { token, spender, ticker, units, spendable: spendable.toString() };
  });

// The browser names each one again: its function, its key, its value.
export const takeByHand = (sent: Effect.Success<ReturnType<typeof sendByHand>>) =>
  Effect.gen(function* () {
    const erc20 = Token(sent.token);
    const tickers = yield* Call.cacheOf(Token.symbol);
    yield* Cache.set(tickers, yield* Call.cacheKey(erc20.symbol()), sent.ticker);
    const decimals = yield* Call.cacheOf(Token.decimals);
    yield* Cache.set(decimals, yield* Call.cacheKey(erc20.decimals()), sent.units);
    // The minute of the rule starts again here: when the server read it is lost.
    const allowances = yield* Call.cacheOf(Token.allowance);
    yield* Cache.set(
      allowances,
      yield* Call.cacheKey(erc20.allowance(me, sent.spender)),
      BigInt(sent.spendable),
    );
  });

// === across: proposed ==========================================================================
// The server: one line more, whatever the page reads.
export const send = (token: Address.Address, spender: Address.Address) =>
  Effect.gen(function* () {
    const html = yield* card(token, spender);
    return { html, cache: yield* Call.dehydrate };
  });

// The browser: one line, before its first read.
export const take = (sent: { readonly cache: Call.Dehydrated }) => Call.hydrate(sent.cache);

// The same program then finds the symbol, the decimals and the allowance.
// It asks the balance alone.
export const shown = card(USDC, MORPHO);

// === across: what the server sends =============================================================
// What the server sends for the card: plain data. The keys are shortened here.
export const example: Call.Dehydrated = {
  // decimals() of USDC is 6: the 32 bytes the contract answered, as hex.
  // Kept for good, so it has no end.
  "1:0xa0b8…eb48:0x313ce567": {
    answer: "0x0000000000000000000000000000000000000000000000000000000000000006",
  },
  // allowance(me, spender) is 2500000n. A bigint never travels: its 32 bytes do.
  // The browser decodes them with its own definition, and has the bigint again.
  "1:latest:0xa0b8…eb48:0xdd62ed3e…": {
    answer: "0x00000000000000000000000000000000000000000000000000000000002625a0",
    // Read by the server at 12:00:20 under a rule of one minute: it ends at 12:01:20.
    until: 1797422480000,
  },
  // symbol() has its entry too. balanceOf(me) has none: it is not kept.
};

// === across: render.ts =========================================================================
// One render alone: what its reads got and is kept, and nothing another page read.
export const render = (token: Address.Address, spender: Address.Address) =>
  Effect.gen(function* () {
    const [cache, html] = yield* card(token, spender).pipe(Call.recorded);
    return { html, cache };
  });

// === across: block.ts ==========================================================================
// A page that is the same on both sides. The server reads at one block, by its hash. An
// answer at a block hash never changes, so every read is kept: the balance too.
export const pinned = (token: Address.Address, spender: Address.Address, blockHash: Hash.Hash) =>
  Effect.gen(function* () {
    const [cache, html] = yield* card(token, spender).pipe(
      Call.block({ blockHash }),
      Call.recorded,
    );
    return { html, cache, blockHash };
  });

// The browser runs the same program at the same block: nothing is asked.
// Then it follows the head, as any page does.
export const resume = (page: { readonly cache: Call.Dehydrated; readonly blockHash: Hash.Hash }) =>
  Effect.gen(function* () {
    yield* Call.hydrate(page.cache);
    return yield* card(USDC, MORPHO).pipe(Call.block({ blockHash: page.blockHash }));
  });

// === across: build.ts ==========================================================================
// Hoisted whole. A build step reads a token list once,
// and writes everything the program keeps to a file.
export const build = Effect.gen(function* () {
  yield* Effect.forEach(
    listed,
    (token) => Call.all([Erc20(token).symbol(), Erc20(token).name(), Erc20(token).decimals()]),
    { concurrency: "unbounded", discard: true },
  );
  return JSON.stringify(yield* Call.dehydrate);
});

// The app ships the file and starts with it, on the server and in the browser.
export const known = Call.hydrate(shipped);
// an imported `.json` file types as what Call.hydrate takes: `answer` a string, no brand
export const fromFile: Call.Dehydrated = shipped;

// === what the types say ========================================================================
expectType<Same<typeof Call.dehydrate, Effect.Effect<Call.Dehydrated>>>();
expectType<Same<typeof known, Effect.Effect<void>>>();
expectType<Same<Effect.Success<ReturnType<typeof render>>["cache"], Call.Dehydrated>>();
expectType<Same<Effect.Success<ReturnType<typeof render>>["html"], string>>();
// the effect's errors and services, kept through Call.recorded piped bare
expectType<Same<Effect.Error<ReturnType<typeof render>>, Effect.Error<ReturnType<typeof card>>>>();
expectType<
  Same<Effect.Services<ReturnType<typeof render>>, Effect.Services<ReturnType<typeof card>>>
>();
// two merge with a spread, and JSON gives one back
export const merged: Call.Dehydrated = { ...example, ...shipped };
export const parsed: Call.Dehydrated = JSON.parse(JSON.stringify(merged)) as Call.Dehydrated;

// @ts-expect-error an entry is an answer with its end: bytes alone are not one
export const refusedEntry = Call.hydrate({ "1:0x00:0x313ce567": "0x06" });

// @ts-expect-error a bigint never travels: an answer is the bytes as hex, a string
export const refusedBigint = Call.hydrate({ "1:0x00:0x313ce567": { answer: 6n } });

// @ts-expect-error an end is in milliseconds, a number
export const refusedEnd = Call.hydrate({ "1:0x00:0x313ce567": { answer: "0x06", until: "soon" } });

// === generic wrappers: what a library of the program's own exports ============================
// Any program, recorded: its answer, errors and services as they are.
export const recordedOf = <A, E, R>(program: Effect.Effect<A, E, R>) => Call.recorded(program);
// Any program, then everything kept.
export const thenDehydrated = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.andThen(program, Call.dehydrate);
// Any value sent, taken.
export const hydratedFrom = <D extends Call.Dehydrated>(sent: D) => Call.hydrate(sent);
// A program piped through Call.recorded, bare.
export const pipedRecorded = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  program.pipe(Call.recorded);

expectType<
  Same<
    ReturnType<typeof recordedOf<1, "e", "r">>,
    Effect.Effect<[dehydrated: Call.Dehydrated, result: 1], "e", "r">
  >
>();
expectType<
  Same<ReturnType<typeof pipedRecorded<1, "e", "r">>, ReturnType<typeof recordedOf<1, "e", "r">>>
>();
expectType<
  Same<ReturnType<typeof thenDehydrated<1, "e", "r">>, Effect.Effect<Call.Dehydrated, "e", "r">>
>();
expectType<Same<ReturnType<typeof hydratedFrom<{}>>, Effect.Effect<void>>>();
