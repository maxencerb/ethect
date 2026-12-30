/**
 * Two machines for the dehydrated cache: a server and a browser, each a fake node given for a
 * chain and a `Call.caching` of its own, as two processes have two registries. One `TestClock`
 * for both: the test moves it.
 */
import { BigDecimal, Effect, Layer } from "effect";
import { encodeAbiParameters, toFunctionSelector } from "viem";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc20,
  Fn,
  type Hex,
  type Transport,
} from "../../../src/index.ts";
import { Caching } from "../../../src/call/cache/configuration.ts";
import { register } from "../../../src/internal/chain.ts";
import { callsOf } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";
import { chain, multicall3 } from "../../harness/chains.ts";

export type Node = ReturnType<typeof FakeNode.make>;

/** How many calls a node ran, in all: an aggregate counts each call in it. */
export const ran = (node: Node) =>
  callsOf(node).reduce((sum, { calls }) => sum + (calls?.length ?? 1), 0);

/** One machine: its node, given for `chainId`, and how a program runs on it. */
export interface Machine {
  readonly node: Node;
  readonly caching: Layer.Layer<never, never, never>;
  /** Runs an effect on this machine: its node, its reader, its memories. */
  readonly run: <A, E>(
    effect: Effect.Effect<A, E, Transport.Transport | Call.Reader>,
  ) => Effect.Effect<A, E>;
  /** Calls and requests since the last time it was asked. */
  readonly since: () => { readonly calls: number; readonly requests: number };
}

/** A machine with a node given for `chainId` (10 by default), and a registry of its own. */
export const machine = (
  options: FakeNode.Options & {
    readonly chainId?: number;
    readonly caching?: Layer.Layer<never, never, never>;
  } = {},
): Machine => {
  const node = FakeNode.make(options);
  register(node.transport, chain(options.chainId ?? 10, { contracts: multicall3(0n) }));
  const caching = options.caching ?? Call.caching({});
  let seen = { calls: 0, requests: 0 };
  return {
    node,
    caching,
    run: (effect) => effect.pipe(Effect.provide(caching), node.provide),
    since: () => {
      const now = { calls: ran(node), requests: node.count("eth_call") };
      const delta = { calls: now.calls - seen.calls, requests: now.requests - seen.requests };
      seen = now;
      return delta;
    },
  };
};

/** What travels: the value through JSON, as a page sends it. */
export const wire = (dehydrated: Call.Dehydrated): Call.Dehydrated =>
  JSON.parse(JSON.stringify(dehydrated)) as Call.Dehydrated;

export const me = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed" as Address.Address;
export const MORPHO = "0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb" as Address.Address;
export const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;

/** The page's token: `Erc20`, its `allowance` kept a minute by the program's rule. */
export const Token = Contract.rules(Erc20, {
  allowance: { cache: { timeToLive: "1 minute" } },
});

const selector = (signature: string) => toFunctionSelector(signature);

/** The bytes a token answers, by selector: USDC's, with 2.5 to spend and 1.5 held. */
export const tokenAnswers: Readonly<Record<string, Hex.Hex>> = {
  [selector("symbol()")]: encodeAbiParameters([{ type: "string" }], ["USDC"]),
  [selector("name()")]: encodeAbiParameters([{ type: "string" }], ["USD Coin"]),
  [selector("decimals()")]: FakeNode.word(6),
  [selector("allowance(address,address)")]: FakeNode.word(2_500_000),
  [selector("balanceOf(address)")]: FakeNode.word(1_500_000),
};

/** A node whose every contract is that token. */
export const token = ({ data }: FakeNode.Asked): FakeNode.Answer =>
  tokenAnswers[data.slice(0, 10)] ?? { revert: "0x" };

/** The page's card: one program for the page, which the server runs and the browser after it. */
export const card = (token: Address.Address, spender: Address.Address, me: Address.Address) =>
  Effect.gen(function* () {
    const [symbol, decimals, allowance, balance] = yield* Call.all([
      Token(token).symbol(), // kept for good
      Token(token).decimals(), // kept for good
      Token(token).allowance(me, spender), // kept a minute
      Token(token).balanceOf(me), // not kept
    ]);
    const show = (units: bigint) => BigDecimal.format(BigDecimal.make(units, decimals));
    return `<p>${show(balance)} ${symbol}, ${show(allowance)} approved</p>`;
  });

/** A function that returns its argument, under the rule given: a definition of its own each time. */
export const echo = (cache?: Fn.Cache<bigint, Fn.Failure<never>>) =>
  Fn.view<[value: bigint]>()("echo", {
    inputs: [Abi.uint256],
    outputs: Abi.uint256,
    ...(cache !== undefined && { cache }),
  });

/** A read, and the same again once it is answered. */
export const twice = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  Effect.all([read, read], { concurrency: 1 });

/** A store in memory that says what it was asked and given. */
export const recording = () => {
  const asked: Array<string> = [];
  const written: Array<string> = [];
  const store: Call.Store = {
    get: (key) => Effect.sync(() => void asked.push(key)),
    set: (key) => Effect.sync(() => void written.push(key)),
  };
  return { asked, written, store };
};

/** The registry of a `Call.caching` layer. */
export const registryOf = (layer: Layer.Layer<never>) =>
  Effect.provide(
    Effect.gen(function* () {
      return (yield* Caching).registry;
    }),
    layer,
  );
