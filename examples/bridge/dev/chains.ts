import { readFileSync } from "node:fs";
import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import type { Address, Hex } from "@ethect/core";
import { AnvilNode } from "@ethect/core/testing";
import { ethereum, l2 } from "../src/chains.ts";

/** A chain at one block, with the accounts that the bridge of Base touches. */
interface World {
  readonly number: number;
  readonly timestamp: number;
  readonly codes: ReadonlyArray<Hex.Hex>;
  readonly accounts: Readonly<
    Record<
      Address.Address,
      {
        readonly code?: number;
        readonly balance?: Hex.Hex;
        readonly storage?: Readonly<Record<Hex.Hex, Hex.Hex>>;
      }
    >
  >;
}

// The real contracts, as the tests of the library read them from Ethereum and from Base.
const recorded = (name: string): World =>
  JSON.parse(
    readFileSync(
      new URL(`../../../packages/core/test/fixtures/op-stack/${name}.json`, import.meta.url),
      "utf8",
    ),
  );

const word = (hex: string) => `0x${hex.slice(2).padStart(64, "0")}`;

const WORLDS = { ethereum: recorded("ethereum"), l2: recorded("base-contracts") };

/**
 * When both chains start: at the later of the two recordings, and never today. The page counts the
 * time of a withdrawal from the pace of the last claims, and a claim made today beside recorded
 * ones would make that pace slower each day.
 */
const START = Math.max(WORLDS.ethereum.timestamp, WORLDS.l2.timestamp);

/** An anvil that starts at the block of a world, with its accounts. Gives its URL. */
const start = (chainId: number, world: World, ...more: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { httpUrl } = yield* AnvilNode.make({
      args: [
        `--chain-id=${chainId}`,
        `--number=${world.number}`,
        `--timestamp=${START}`,
        "--auto-impersonate", // the guardian of the bridge and its messenger have no key here
        ...more,
      ],
      startTimeout: "30 seconds",
    });
    const calls = Object.entries(world.accounts).flatMap(
      ([address, { code, balance, storage = {} }]) => [
        ...(code === undefined ? [] : [["anvil_setCode", address, world.codes[code]]]),
        ...(balance === undefined ? [] : [["anvil_setBalance", address, balance]]),
        ...Object.entries(storage).map(([slot, value]) => [
          "anvil_setStorageAt",
          address,
          word(slot),
          word(value),
        ]),
      ],
    );
    // One request for the hundreds of them.
    yield* Effect.promise(() =>
      fetch(httpUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          calls.map(([method, ...params], id) => ({ jsonrpc: "2.0", id, method, params })),
        ),
      }).then((response) => response.text()),
    );
    return httpUrl;
  });

/** The two chains, until the scope closes. They know nothing of each other: see `rollup.ts`. */
export const startChains = Effect.all(
  {
    ethereum: start(ethereum.id, WORLDS.ethereum),
    l2: start(l2.id, WORLDS.l2, "--network", "optimism"),
  },
  { concurrency: "unbounded" },
).pipe(Effect.provide(NodeServices.layer));
