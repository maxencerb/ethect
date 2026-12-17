import { assert, describe, it } from "@effect/vitest";
import { Duration, Pipeable } from "effect";
import * as viem from "viem/chains";
import { address as MULTICALL3 } from "../src/call/batching/multicall3.ts";
import * as chains from "../src/chains.ts";
import { Chain } from "../src/index.ts";

const names = [
  "mainnet",
  "sepolia",
  "base",
  "baseSepolia",
  "optimism",
  "optimismSepolia",
  "arbitrum",
  "arbitrumSepolia",
  "polygon",
  "anvil",
] as const;

/** What viem says of a chain, in the words of this package. A field viem leaves out is left out. */
const ported = (chain: viem.Chain) => {
  const contracts: Record<string, { address: string; blockCreated: bigint }> = {};
  for (const name of ["multicall3", "ensUniversalResolver"] as const) {
    const contract = chain.contracts?.[name];
    if (contract !== undefined && "address" in contract && contract.blockCreated !== undefined) {
      contracts[name] = {
        address: contract.address.toLowerCase(),
        blockCreated: BigInt(contract.blockCreated),
      };
    }
  }
  const webSocket = chain.rpcUrls.default.webSocket;
  const explorer = chain.blockExplorers?.default;
  return {
    id: chain.id,
    name: chain.name,
    nativeCurrency: chain.nativeCurrency,
    rpc: {
      http: [...chain.rpcUrls.default.http],
      ...(webSocket ? { webSocket: [...webSocket] } : {}),
    },
    ...(explorer ? { explorers: [{ name: explorer.name, url: explorer.url }] } : {}),
    ...(chain.blockTime === undefined ? {} : { blockTime: Duration.millis(chain.blockTime) }),
    ...(Object.keys(contracts).length === 0 ? {} : { contracts }),
    ...(chain.testnet === true ? { testnet: true } : {}),
    ...(chain.sourceId === undefined ? {} : { sourceId: chain.sourceId }),
  };
};

/**
 * Where this package says what viem does not: each is measured by `vp run verify:chains`, but
 * `local`, which says what the library does with the answers read on the chain.
 */
const beside: Partial<Record<(typeof names)[number], Partial<Chain.Fields>>> = {
  // viem gives Sepolia no block time. Its slots are those of Ethereum.
  sepolia: { blockTime: Duration.seconds(12) },
  // every anvil is chain 31337, and starts from nothing: its answers are kept per transport
  anvil: { local: true },
};

describe("the chains of @ethect/core/chains", () => {
  it("are these ten", () => {
    assert.deepStrictEqual(Object.keys(chains).sort(), [...names].sort());
  });

  it.each(names)("%s says what viem says of it", (name) => {
    const chain = chains[name];
    assert.deepStrictEqual({ ...chain }, { ...ported(viem[name]), ...beside[name] });
  });

  it.each(names)("%s is plain data that pipes", (name) => {
    const chain = chains[name];
    assert.strictEqual(Object.getPrototypeOf(chain), Pipeable.Prototype);
    assert.strictEqual(
      chain.pipe((given) => given.id),
      chain.id,
    );
    // nothing of it is a function, a class or a layer: it is copied and compared as data
    assert.deepStrictEqual(Chain.make({ ...chain }), chain);
    assert.doesNotThrow(() => structuredClone({ ...chain, blockTime: undefined }));
  });

  it("have each an id of their own, and a first URL that needs no key", () => {
    const all = Object.values(chains);
    assert.strictEqual(new Set(all.map((chain) => chain.id)).size, all.length);
    for (const chain of all) {
      const first = new URL(chain.rpc.http[0]!);
      assert.strictEqual(first.protocol, chain === chains.anvil ? "http:" : "https:", chain.name);
      assert.strictEqual(first.username + first.password + first.search, "", chain.name);
    }
  });

  it("have Multicall3 at its usual address, but for a local node, which has none", () => {
    for (const chain of Object.values(chains)) {
      if (chain === chains.anvil) {
        assert.isUndefined(chain.contracts, chain.name);
        continue;
      }
      const multicall3 = chain.contracts?.multicall3;
      assert.strictEqual(multicall3?.address, MULTICALL3, chain.name);
      // a block before which nothing is asked of it
      assert.isAbove(Number(multicall3?.blockCreated), 0, chain.name);
    }
  });

  it("say which chain a testnet or a rollup settles on, and it is one of them", () => {
    const ids = new Set(Object.values(chains).map((chain) => chain.id));
    for (const chain of Object.values(chains)) {
      if (chain.sourceId !== undefined) assert.isTrue(ids.has(chain.sourceId), chain.name);
    }
    assert.deepStrictEqual(
      Object.values(chains)
        .filter((chain) => chain.testnet === true)
        .map((chain) => chain.id)
        .sort((a, b) => a - b),
      [84_532, 421_614, 11_155_111, 11_155_420],
    );
  });
});
