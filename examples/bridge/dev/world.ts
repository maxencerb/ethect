import { Context, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { type Address, Transport, Tx } from "@ethect/core";
import { Anvil } from "@ethect/core/rpc";
import { TestSigner, TestWallet } from "@ethect/core/testing";
import { deployToken, Token } from "@ethect/examples-devnet";
import * as Wallets from "../../devnet/src/wallets.ts";
import * as UsdBaseCoin from "../contracts/bytecode/UsdBaseCoin.ts";
import { ethereum, l2 } from "../src/chains.ts";
import { TOKENS } from "../src/tokens.ts";
import { startChains } from "./chains.ts";
import * as Rollup from "./rollup.ts";

/** Where the two chains answer. */
class Urls extends Context.Service<Urls, Effect.Success<typeof startChains>>()("bridge/Urls") {}

const Nodes = Layer.unwrap(
  Effect.map(Urls, (urls) =>
    Transport.chains([
      ethereum.pipe(Transport.http(urls.ethereum)),
      l2.pipe(Transport.http(urls.l2)),
    ]),
  ),
).pipe(Layer.provideMerge(Layer.effect(Urls, startChains)), Layer.provide(FetchHttpClient.layer));

/** Puts the tokens of the page at their addresses, and gives some to each account. */
const deal = (accounts: ReadonlyArray<Address.Address>) =>
  Effect.gen(function* () {
    for (const { symbol, decimals, at } of TOKENS) {
      if (!at) continue;
      yield* deployToken(symbol, symbol, decimals, at.ethereum);
      for (const account of accounts) {
        const mint = Token(at.ethereum).mint(account, 1_000n * 10n ** BigInt(decimals));
        yield* Tx.send(mint);
      }
    }
  }).pipe(Effect.provide(TestSigner.layer({ unattended: true })), Transport.on(ethereum));

/** The two chains, what carries things between them, and two wallets. */
export class World extends Context.Service<World>()("bridge/World", {
  make: Effect.gen(function* () {
    const [alice, bob, carol, dave] = TestSigner.accounts;
    yield* deal([alice, bob, carol, dave]);
    yield* Anvil.setCode(TOKENS[2]!.at!.l2, UsdBaseCoin.runtime).pipe(Transport.on(l2));
    yield* Anvil.setBalance(dave, 0n).pipe(Transport.on(l2));
    return {
      urls: yield* Urls,
      rollup: yield* Rollup.make,
      accounts: { alice, bob, carol, dave },
      // The plain one has never heard of the L2: the page has it added.
      ...(yield* Wallets.makeWith((options, id) =>
        TestWallet.onChains({
          ...options,
          chains: id === "batching" ? [ethereum.id, l2.id] : [ethereum.id],
        }),
      )),
    };
  }),
}) {
  static readonly layer = Layer.effect(World, World.make).pipe(Layer.provideMerge(Nodes));
}

/** What an effect finds on the two chains. It says which one with `Transport.on`. */
export type Services = Layer.Success<typeof World.layer>;
