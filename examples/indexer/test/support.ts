import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Address, Block, Chain, Transport, Tx } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { AnvilNode, TestSigner } from "@ethect/core/testing";
import { Effect, Layer, Schedule } from "effect";
import { FetchHttpClient } from "effect/http";
import { deployToken, Mintable } from "../contracts/deploy.ts";
import { Indexer } from "../src/Indexer.ts";
import { node } from "../src/node.ts";
import type { Source } from "../src/source.ts";
import { Store } from "../src/Store.ts";

export const first = Chain.make({ ...anvil, name: "Anvil 1" });
export const second = Chain.make({ ...anvil, id: 31_338, name: "Anvil 2" });

/** The first two accounts of every anvil. */
export const ALICE = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
export const BOB = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

/** Two fresh chains, each with a node of its own, and a signer over their accounts. */
export const TwoChains = Effect.gen(function* () {
  const [one, two] = yield* Effect.all(
    [AnvilNode.make(), AnvilNode.make({ args: ["--chain-id", String(second.id)] })],
    { concurrency: 2 },
  );
  return Transport.chains([node(first, one.httpUrl), node(second, two.httpUrl)]);
}).pipe(
  Layer.unwrap,
  Layer.merge(TestSigner.layer({ unattended: true })),
  Layer.provide([NodeServices.layer, FetchHttpClient.layer]),
  // The nodes are next door: a new block is seen at once.
  Layer.provideMerge(Layer.succeed(Block.Interval)("20 millis")),
);

/** A database file that is removed with the test. */
export const temporaryDatabase = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "indexer-"))),
  (folder) => Effect.sync(() => rmSync(folder, { recursive: true })),
).pipe(Effect.map((folder) => join(folder, "indexer.db")));

/** The indexer over `database`, for as long as the effect it is provided to runs. */
export const indexing = (sources: ReadonlyArray<Source>, database: string) =>
  Layer.provideMerge(Indexer.layer(sources), Store.layer(database));

/** Reads until the answer is as wanted. The timeout of the test says when to give up. */
export const eventually =
  <A>(wanted: (value: A) => boolean) =>
  <E, R>(read: Effect.Effect<A, E, R>) =>
    Effect.repeat(read, { until: wanted, schedule: Schedule.spaced("20 millis") });

/** A token of the first chain. */
export const token = Effect.map(deployToken("USD Coin", "USDC", 6), (deployed): Source => ({
  chainId: first.id,
  ...deployed,
}));

export const mint = (source: Source, to: Address.Address, value: bigint) =>
  Mintable(source.address).mint(to, value).pipe(Tx.send);

/** Waits for the transfers of the first chain to have these amounts, the oldest first. */
export const amountsBecome = (...expected: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const store = yield* Store;
    const rows = yield* store.transfers({ chainId: first.id, limit: 500 });
    return rows.map((row) => Number(row.amount)).toReversed();
  }).pipe(eventually((found) => found.join() === expected.join()));
