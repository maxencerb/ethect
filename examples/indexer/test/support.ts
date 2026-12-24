import { join } from "node:path";
import { Effect, Layer } from "effect";
import { Address, Chain, Tx } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { deployToken, eventually, Local, temporaryFolder, Token } from "@ethect/examples-devnet";
import { Indexer } from "../src/Indexer.ts";
import { node } from "../src/node.ts";
import type { Source } from "../src/source.ts";
import { Store } from "../src/Store.ts";

export const first = Chain.make({ ...anvil, name: "Anvil 1" });
export const second = Chain.make({ ...anvil, id: 31_338, name: "Anvil 2" });

/** The first two accounts of every anvil. */
export const ALICE = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
export const BOB = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

export const TwoChains = Local.chains([first, second], { node });

/** A database file that is removed with the test. */
export const temporaryDatabase = Effect.map(temporaryFolder, (folder) =>
  join(folder, "indexer.db"),
);

/** The indexer over `database`, for as long as the effect it is provided to runs. */
export const indexing = (sources: ReadonlyArray<Source>, database: string) =>
  Layer.provideMerge(Indexer.layer(sources), Store.layer(database));

/** A token of the first chain. */
export const token = Effect.map(deployToken("USD Coin", "USDC", 6), (deployed): Source => ({
  chainId: first.id,
  ...deployed,
}));

export const mint = (source: Source, to: Address.Address, value: bigint) =>
  Tx.send(Token(source.address).mint(to, value));

/** Waits for the transfers of the first chain to have these amounts, the oldest first. */
export const amountsBecome = (...expected: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const store = yield* Store;
    const rows = yield* store.transfers({ chainId: first.id, limit: 500 });
    return rows.map((row) => Number(row.amount)).toReversed();
  }).pipe(eventually((found) => found.join() === expected.join()));
