/**
 * What the cache of the read costs, and what it saves: one read of a function that says
 * nothing, the same at a block, one read of a function with a rule that is not kept yet, 100
 * reads in one `eth_call` (of a function, and raw), a read of an answer kept for good, and the
 * page's case of 20 holders, each row a `Call.all`, first run and later run. Then what a
 * definition can say: `symbol` decoded through `Abi.oneOf` against a string alone, and 100
 * quotes of a function said to have no side effects, at 500,000 gas each, counted in requests.
 * Then what travels: the first read of a hydrated key beside a read of a kept answer, and
 * `Call.dehydrate` and `Call.hydrate` of 60 entries, the symbol, name and decimals of 20 tokens,
 * and `Call.recorded` of one key read 1,000 times.
 * Over the in-memory node of `rpc/node.ts`, which answers `decimals`, `symbol` and `name` as a
 * token does.
 *
 *   cd packages/bench && vpx src/speed/rules.bench.ts [group…]
 */
import { gzipSync } from "node:zlib";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Abi, Address, Call, Contract, Erc20, Fn, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionResult,
  multicall3Abi,
  type Hex,
} from "viem";
import { compare, type CompareOptions, type Contenders } from "../harness.ts";
import * as Node from "./rpc/node.ts";

const FILE = "rules";
const only = process.argv.slice(2);
const wanted = (group: string) => only.length === 0 || only.some((word) => group.includes(word));
const run = async (group: string, contenders: () => Contenders, options: CompareOptions = {}) => {
  if (wanted(group)) await compare(FILE, group, contenders(), options);
};

const DECIMALS = encodeAbiParameters([{ type: "uint8" }], [6]);
const SYMBOL = encodeAbiParameters([{ type: "string" }], ["USDC"]);
const NAME = encodeAbiParameters([{ type: "string" }], ["USD Coin"]);

/** What one call is answered with: a token's `decimals`, `symbol` and `name`, and one word for the rest. */
const one = (data: string): Hex =>
  data.startsWith("0x313ce567")
    ? DECIMALS
    : data.startsWith("0x95d89b41")
      ? SYMBOL
      : data.startsWith("0x06fdde03")
        ? NAME
        : (Node.WORD as Hex);

const aggregates = new Map<string, string>();
const aggregate = (data: string): string => {
  let answer = aggregates.get(data);
  if (answer === undefined) {
    const { args } = decodeFunctionData({ abi: multicall3Abi, data: data as Hex });
    const calls = args[0] as ReadonlyArray<{ readonly callData: string }>;
    answer = encodeFunctionResult({
      abi: multicall3Abi,
      functionName: "aggregate3",
      result: calls.map(({ callData }) => ({ success: true, returnData: one(callData) })),
    } as never);
    aggregates.set(data, answer);
  }
  return answer;
};

/** Requests made since the last `take`: `eth_call`s, each an `aggregate3` or a call of its own. */
let requests = 0;
const take = () => {
  const made = requests;
  requests = 0;
  return made;
};

const provider = {
  request: async ({ method, params }: { method: string; params?: ReadonlyArray<any> }) => {
    if (method !== "eth_call") return Node.answer(method, params ?? []);
    requests++;
    const { to, data } = params![0];
    return String(to).toLowerCase() === Node.MULTICALL3 && data.startsWith("0x82ad56cb")
      ? aggregate(data)
      : one(data);
  },
  on: () => undefined,
  removeListener: () => undefined,
};

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const OWNERS = Array.from({ length: 100 }, (_, index) =>
  Address.makeUnsafe(`0x${(index + 1).toString(16).padStart(40, "0")}`),
);
const OWNER = OWNERS[0]!;
const TWENTY = OWNERS.slice(0, 20);
const usdc = Erc20(USDC);
const RAW = OWNERS.map((owner) => ({
  to: USDC,
  data: Effect.runSync(Fn.encode(Erc20.balanceOf(owner))),
}));

// `balanceOf` kept a minute, where a version has rules; as it is, where it has none
const rules = (Fn as { readonly rules?: (fn: unknown, rules: object) => unknown }).rules;
const kept = (
  rules === undefined
    ? Erc20.balanceOf
    : rules(Erc20.balanceOf, { cache: { timeToLive: "1 minute" } })
) as typeof Erc20.balanceOf;
/** An owner not read before: each read of `kept` misses, and leaves an answer in memory. */
let fresh = 0n;
const unread = () =>
  Address.makeUnsafe(`0x${(++fresh + (1n << 100n)).toString(16).padStart(40, "0")}`);

// The cache of this version, when it has one: a memory made for one run (`Call.caching` makes
// its registry when called), and the process's own for the runtime.
const caching = (Call as unknown as { readonly caching?: (options: object) => Layer.Layer<never> })
  .caching;
const node = Transport.layer(mainnet.pipe(Transport.eip1193(provider)));
const runtime = ManagedRuntime.make(node);

/** 20 well-known mainnet tokens: address, symbol, name, decimals. */
const TOKENS: ReadonlyArray<readonly [Address.Address, string, string, number]> = (
  [
    ["0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", "USDC", "USD Coin", 6],
    ["0xdac17f958d2ee523a2206206994597c13d831ec7", "USDT", "Tether USD", 6],
    ["0x6b175474e89094c44da98b954eedeac495271d0f", "DAI", "Dai Stablecoin", 18],
    ["0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", "WETH", "Wrapped Ether", 18],
    ["0x2260fac5e5542a773aa44fbcfedf7c193bc2c599", "WBTC", "Wrapped BTC", 8],
    ["0x514910771af9ca656af840dff83e8264ecf986ca", "LINK", "ChainLink Token", 18],
    ["0x1f9840a85d5af5bf1d1762f925bdaddc4201f984", "UNI", "Uniswap", 18],
    ["0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9", "AAVE", "Aave Token", 18],
    ["0x9f8f72aa9304c8b593d555f12ef6589cc3a579a2", "MKR", "Maker", 18],
    ["0xc011a73ee8576fb46f5e1c5751ca3b9fe0af2a6f", "SNX", "Synthetix Network Token", 18],
    ["0xd533a949740bb3306d119cc777fa900ba034cd52", "CRV", "Curve DAO Token", 18],
    ["0x5a98fcbea516cf06857215779fd812ca3bef1b32", "LDO", "Lido DAO Token", 18],
    ["0xae7ab96520de3a18e5e111b5eaab095312d7fe84", "stETH", "Liquid staked Ether 2.0", 18],
    ["0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0", "wstETH", "Wrapped liquid staked Ether 2.0", 18],
    ["0xbe9895146f7af43049ca1c1ae358b0541ea49704", "cbETH", "Coinbase Wrapped Staked ETH", 18],
    ["0xae78736cd615f374d3085123a210448e74fc6393", "rETH", "Rocket Pool ETH", 18],
    ["0x58d97b57bb95320f9a05dc918aef65434969c2b2", "MORPHO", "Morpho Token", 18],
    ["0x6982508145454ce325ddbe47a25d4ec3d2311933", "PEPE", "Pepe", 18],
    ["0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce", "SHIB", "SHIBA INU", 18],
    ["0x4c9edd5852cd905f086c759e8383e09bff1e68b3", "USDe", "USDe", 18],
  ] as const
).map(([address, symbol, name, decimals]) => [Address.makeUnsafe(address), symbol, name, decimals]);
const answers = new Map(
  TOKENS.map(([address, symbol, name, decimals]) => [
    address.toLowerCase(),
    {
      "0x313ce567": encodeAbiParameters([{ type: "uint8" }], [decimals]),
      "0x95d89b41": encodeAbiParameters([{ type: "string" }], [symbol]),
      "0x06fdde03": encodeAbiParameters([{ type: "string" }], [name]),
    } as Readonly<Record<string, Hex>>,
  ]),
);
/** What one of the 20 tokens answers, by its address. */
const named = (to: string, data: string): Hex =>
  answers.get(to.toLowerCase())?.[data.slice(0, 10)] ?? (Node.WORD as Hex);
const tokensNode = Transport.layer(
  mainnet.pipe(
    Transport.eip1193({
      ...provider,
      request: async ({ method, params }: { method: string; params?: ReadonlyArray<any> }) => {
        if (method !== "eth_call") return Node.answer(method, params ?? []);
        const { to, data } = params![0];
        if (String(to).toLowerCase() !== Node.MULTICALL3 || !data.startsWith("0x82ad56cb"))
          return named(to, data);
        const { args } = decodeFunctionData({ abi: multicall3Abi, data: data as Hex });
        const calls = args[0] as ReadonlyArray<{
          readonly target: string;
          readonly callData: string;
        }>;
        return encodeFunctionResult({
          abi: multicall3Abi,
          functionName: "aggregate3",
          result: calls.map(({ target, callData }) => ({
            success: true,
            returnData: named(target, callData),
          })),
        } as never);
      },
    }),
  ),
);
await runtime.runPromise(Effect.void);

/** One row of the page's case: what it shows, read together. */
const row = (user: Address.Address) =>
  Effect.map(
    Call.all([usdc.balanceOf(user), usdc.decimals(), usdc.symbol()]),
    ([balance, units, ticker]) => `${user}: ${balance} ${units} ${ticker}`,
  );
const holders = Effect.forEach(TWENTY, row, { concurrency: "unbounded" });
/** The program with a memory of its own, made for this run: a first run. */
const first = <A, E>(program: Effect.Effect<A, E, any>) =>
  caching === undefined ? program : Effect.provide(program, caching({}));

await run(
  "read: one balanceOf, no rule",
  () => ({
    "usdc.balanceOf(owner)": () => runtime.runPromise(usdc.balanceOf(OWNER)),
    "usdc.balanceOf(owner).pipe(Call.block(n))": () =>
      runtime.runPromise(usdc.balanceOf(OWNER).pipe(Call.block(21_000_000n))),
  }),
  { time: 1500 },
);

await run(
  "read: one balanceOf with a rule, not kept yet",
  () => ({
    "kept(owner).at(USDC), each owner new": () => runtime.runPromise(kept(unread()).at(USDC)),
  }),
  { time: 1500 },
);

await run(
  "read: 100 balanceOf in one eth_call",
  () => ({
    "Call.all": () => runtime.runPromise(Call.all(OWNERS.map((owner) => usdc.balanceOf(owner)))),
    "Effect.all, unbounded": () =>
      runtime.runPromise(
        Effect.all(
          OWNERS.map((owner) => usdc.balanceOf(owner)),
          { concurrency: "unbounded" },
        ),
      ),
  }),
  { same: (list) => (list as ReadonlyArray<bigint>).join(","), time: 1500 },
);

await run(
  "read: 100 raw calls in one eth_call",
  () => ({
    "Call.all of Call.raw": () => runtime.runPromise(Call.all(RAW.map((call) => Call.raw(call)))),
  }),
  { time: 1500 },
);

await runtime.runPromise(usdc.decimals());
take();
await run(
  "read: decimals, a second time",
  () => ({
    "usdc.decimals()": () => runtime.runPromise(usdc.decimals()),
  }),
  { time: 1500 },
);
// kept for good: no request left, where a version has a cache
if (caching !== undefined && take() !== 0) throw new Error("decimals, a second time, was asked");

await runtime.runPromise(holders);
take();
await run(
  "the page's case: 20 holders, each row a Call.all",
  () => ({
    "first run": () => runtime.runPromise(first(holders)),
    "later run": () => runtime.runPromise(holders),
  }),
  { same: (rows) => (rows as ReadonlyArray<string>).join(","), time: 1500 },
);

// The requests each run sends, counted once.
take();
await runtime.runPromise(first(holders));
const firstRequests = take();
await runtime.runPromise(holders);
console.log(`20 holders: first run ${firstRequests} eth_call, later run ${take()} eth_call`);

// `symbol` of a token that answers a string: what `Abi.oneOf` costs on its first shape. A version
// without it decodes `Erc20.symbol` as a string.
const oneOf = (Abi as { readonly oneOf?: (...types: ReadonlyArray<unknown>) => unknown }).oneOf;
const asString = Fn.view()("symbol", { inputs: [], output: Abi.string });
await run(
  "decode: symbol, a string",
  () => ({
    "Fn.decode(Erc20.symbol, string)": () => Effect.runSync(Fn.decode(Erc20.symbol, SYMBOL)),
    "Fn.decode(of Abi.string, string)": () => Effect.runSync(Fn.decode(asString, SYMBOL)),
    ...(oneOf === undefined
      ? {}
      : {
          "Abi.decode(Abi.oneOf(string, bytes32), string)": (
            (text) => () =>
              Effect.runSync(Abi.decode(text, SYMBOL))
          )(oneOf(Abi.string, Abi.bytes32) as typeof Abi.string),
        }),
  }),
  { same: (text) => text, time: 1500 },
);

// 100 quotes of a function said to have no side effects, at 500,000 gas each: the requests they
// leave in, with the reader's `maxGas` of 50,000,000. A version without the rule has no such read.
if (oneOf !== undefined) {
  const Quoter = Contract.rules(
    Abi.parse(["function quote(uint256 amountIn) returns (uint256 amountOut)"]),
    { quote: { sideEffects: false, gas: 500_000n } } as never,
  ) as unknown as (at: Address.Address) => {
    readonly quote: (amountIn: bigint) => Effect.Effect<bigint>;
  };
  const quoter = Quoter(USDC);
  const quotes = Effect.forEach(OWNERS, (_, index) => quoter.quote(BigInt(index)), {
    concurrency: "unbounded",
  });
  await runtime.runPromise(quotes);
  take();
  await runtime.runPromise(quotes);
  console.log(`100 quotes at 500,000 gas: ${take()} eth_call`);
}
// What travels from a server to a browser, where a version has it.
const travel = Call as unknown as {
  readonly hydrate?: (dehydrated: object) => Effect.Effect<void>;
  readonly dehydrate?: Effect.Effect<Readonly<Record<string, unknown>>>;
  readonly recorded?: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<unknown, E, R>;
};
const { hydrate, dehydrate, recorded } = travel;
if (caching !== undefined && hydrate !== undefined && dehydrate !== undefined) {
  // a kept answer; and a memory of its own for what is hydrated, whose 1,000 answers at most
  // push nothing out of `kept`'s: its key for any owner, made from the key of `OWNER`'s
  await runtime.runPromise(kept(OWNER).at(USDC));
  const taken = rules!(Erc20.balanceOf, {
    cache: { timeToLive: "1 minute" },
  }) as typeof Erc20.balanceOf;
  const template = `${mainnet.id}:${await runtime.runPromise(Call.cacheKey(taken(OWNER).at(USDC)))}`;
  const word = OWNER.slice(2).toLowerCase();
  const entryOf = (owner: Address.Address) => ({
    [template.replace(word, owner.slice(2).toLowerCase())]: { answer: Node.WORD },
  });
  const OTHER = OWNERS[1]!;
  take();
  await run(
    "hydrated: a first read of a hydrated key, beside a read of a kept answer",
    () => ({
      "kept(owner), kept": () => runtime.runPromise(kept(OWNER).at(USDC)),
      "Call.hydrate of 1, then its first read": () => {
        const owner = unread();
        return runtime.runPromise(Effect.andThen(hydrate(entryOf(owner)), taken(owner).at(USDC)));
      },
      "Call.hydrate of 1, alone": () => runtime.runPromise(hydrate(entryOf(OTHER))),
    }),
    { time: 1500 },
  );
  if (take() !== 0) throw new Error("a hydrated read, or a kept one, was asked");

  // 60 entries: symbol, name and decimals of 20 tokens, on a server with a memory of its own,
  // over a node of their own that answers each token's
  const server = ManagedRuntime.make(Layer.merge(tokensNode, caching({})));
  const browser = ManagedRuntime.make(Layer.merge(tokensNode, caching({})));
  const tokens = TOKENS.map(([address]) => Erc20(address));
  await server.runPromise(
    Effect.forEach(tokens, (token) => Call.all([token.symbol(), token.name(), token.decimals()]), {
      concurrency: "unbounded",
    }),
  );
  const sent = await server.runPromise(dehydrate);
  if (Object.keys(sent).length !== 60) throw new Error(`${Object.keys(sent).length} entries`);
  const json = JSON.stringify(sent);
  console.log(`60 entries: ${json.length} bytes of JSON, ${gzipSync(json).length} gzipped`);
  await run(
    "hydrated: Call.dehydrate and Call.hydrate of 60 entries",
    () => ({
      "Call.dehydrate, 60": () => server.runPromise(dehydrate),
      "Call.hydrate, 60": () => browser.runPromise(hydrate(sent)),
    }),
    { time: 1500 },
  );

  // one key read 1,000 times inside `Call.recorded`: what it notes and encodes at the end
  if (recorded !== undefined) {
    const thousand = Effect.forEach(Array.from({ length: 1000 }), () => tokens[0]!.decimals());
    await run(
      "hydrated: Call.recorded of one key read 1,000 times",
      () => ({
        "Call.recorded(1,000 reads)": () => server.runPromise(recorded(thousand)),
        "the 1,000 reads alone": () => server.runPromise(thousand),
      }),
      { time: 1500 },
    );
  }
  await server.dispose();
  await browser.dispose();
}
await runtime.dispose();
