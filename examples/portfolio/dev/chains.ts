import { Effect } from "effect";
import { Abi, Address, Hex, Transport, Tx } from "@ethect/core";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode, TestSigner } from "@ethect/core/testing";
import { type ChainSettings, known } from "../src/settings.ts";
import * as Compiled from "./contracts.ts";

const Token = Abi.fromJson(Compiled.Token.abi);
const Names = Abi.fromJson(Compiled.Names.abi);

/** Where the Universal Resolver of ENS is on Ethereum. */
const RESOLVER = Address.makeUnsafe("0xeeeeeeee14d718c2b47d9923deab1335e144eeee");

const deploy = (bytecode: Hex.Hex, args: Hex.Hex = "0x") =>
  Effect.map(Tx.send({ data: Hex.concat(bytecode, args) }), (receipt) => receipt.contractAddress!);

const erc20 = (name: string, symbol: string, decimals: number) =>
  Effect.flatMap(
    Abi.encode([Abi.string, Abi.string, Abi.uint8], [name, symbol, decimals]),
    (args) => deploy(Compiled.Token.bytecode, args),
  );

/** A name as DNS writes it: the length of each label, then the label. */
const dnsName = (name: string): Hex.Hex => {
  const labels = name.split(".").flatMap((label) => [label.length, ...Buffer.from(label)]);
  return `0x${Buffer.from([...labels, 0]).toString("hex")}`;
};

/** The names of the local Ethereum. */
export const people = ["alice.eth", "bob.eth"];

/** Tokens for the first two accounts of a chain, more of them on Ethereum, which has the names. */
const furnish = (id: number) =>
  Effect.gen(function* () {
    yield* AnvilNode.placeMulticall3();
    const [alice, bob] = yield* Eth.accounts();
    const mint = (token: Address.Address, to: Address.Address, units: bigint) =>
      Token(token).mint(to, units).pipe(Tx.send);

    const usdc = yield* erc20("USD Coin", "USDC", 6);
    const weth = yield* erc20("Wrapped Ether", "WETH", 18);
    yield* mint(usdc, alice!, 1_250_500_000n * BigInt(id === 1 ? 2 : 1));
    yield* mint(weth, alice!, 3n * 10n ** 17n);
    yield* mint(usdc, bob!, 42_000_000n);
    if (id !== 1) return [usdc, weth];

    const nameless = yield* deploy(Compiled.NamelessToken.bytecode);
    yield* mint(nameless, alice!, 7n);
    const paused = yield* deploy(Compiled.PausedToken.bytecode);

    const names = yield* deploy(Compiled.Names.bytecode);
    yield* Anvil.setCode(RESOLVER, yield* Eth.getCode(names));
    for (const [i, name] of people.entries()) {
      yield* Names(RESOLVER).set(name, dnsName(name), [alice!, bob!][i]!).pipe(Tx.send);
    }
    return [usdc, weth, nameless, paused];
  }).pipe(Effect.provide(TestSigner.layer({ unattended: true })));

/** A node for each chain of the page, with something in it. They stop with the scope. */
export const startChains = Effect.forEach(
  known,
  (chain) =>
    Effect.gen(function* () {
      const node = yield* AnvilNode.make({ args: ["--chain-id", String(chain.id)] });
      const tokens = yield* furnish(chain.id).pipe(
        Effect.provide(Transport.layer(chain.pipe(Transport.http(node.httpUrl)))),
      );
      return { id: chain.id, url: node.httpUrl, tokens } satisfies ChainSettings;
    }),
  { concurrency: "unbounded" },
);
