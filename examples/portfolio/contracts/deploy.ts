import { Context, Effect, Layer } from "effect";
import { Abi, Address, Amount, type Hex, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import { deploy, deployToken, Local, Token } from "@ethect/examples-devnet";
import type { Prices } from "../src/prices.ts";
import { type ChainSettings, known } from "../src/settings.ts";
import * as NamelessToken from "./bytecode/NamelessToken.ts";
import * as Names from "./bytecode/Names.ts";
import * as PausedToken from "./bytecode/PausedToken.ts";

/** Where the Universal Resolver of ENS is on Ethereum. */
const RESOLVER = Address.makeUnsafe("0xeeeeeeee14d718c2b47d9923deab1335e144eeee");

/** A name as DNS writes it: the length of each label, then the label. */
const dnsName = (name: string): Hex.Hex => {
  const labels = name.split(".").flatMap((label) => [label.length, ...Buffer.from(label)]);
  return `0x${Buffer.from([...labels, 0]).toString("hex")}`;
};

/** Tokens for the first two accounts of a chain, more of them on Ethereum, which has the names. */
const furnish = (id: number) =>
  Effect.gen(function* () {
    yield* AnvilNode.placeMulticall3();
    const [alice, bob] = yield* Eth.accounts();
    const mint = (token: Address.Address, to: Address.Address, units: bigint) =>
      Tx.send(Token(token).mint(to, units));

    const usdc = (yield* deployToken("USD Coin", "USDC", 6)).address;
    const weth = (yield* deployToken("Wrapped Ether", "WETH", 18)).address;
    yield* mint(usdc, alice!, 1_250_500_000n * BigInt(id === 1 ? 2 : 1));
    yield* mint(weth, alice!, (3n * Amount.ether) / 10n);
    yield* mint(usdc, bob!, 42_000_000n);
    if (id !== 1) return [usdc, weth];

    const nameless = (yield* deploy(NamelessToken.creation)).address;
    yield* mint(nameless, alice!, 7n);
    const paused = (yield* deploy(PausedToken.creation)).address;

    yield* deploy(Names.creation, "0x", RESOLVER);
    const names = Abi.fromJson(Names.abi)(RESOLVER);
    yield* Tx.send(names.set("alice.eth", dnsName("alice.eth"), alice!));
    yield* Tx.send(names.set("bob.eth", dnsName("bob.eth"), bob!));
    return [usdc, weth, nameless, paused];
  });

/** Made up, for the chains below: ether and the first two tokens of each. */
export const fakePrices = (chains: ReadonlyArray<ChainSettings>): Prices =>
  Object.fromEntries(
    chains.flatMap(({ id, tokens: [usdc, weth] }) => [
      [`${id}:ether`, 2000],
      [`${id}:${usdc}`, 1],
      [`${id}:${weth}`, 2000],
    ]),
  );

/** A node for each chain of the page, with something in it. They stop with the scope. */
export const startChains = Effect.forEach(
  known,
  (chain) =>
    Effect.gen(function* () {
      const local = yield* Layer.build(Local.chain(chain));
      const tokens = yield* Effect.provide(furnish(chain.id), local);
      const { httpUrl } = Context.get(local, AnvilNode.AnvilNode);
      return { id: chain.id, url: httpUrl, tokens } satisfies ChainSettings;
    }),
  { concurrency: "unbounded" },
);
