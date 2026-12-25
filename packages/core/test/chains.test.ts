import { readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { Duration, Pipeable } from "effect";
import * as viem from "viem/chains";
import { address as MULTICALL3 } from "../src/call/batching/multicall3.ts";
import * as chains from "../src/chains.ts";
import { type Address, Chain } from "../src/index.ts";
import { deployedAt, make as remember } from "../src/call/batching/memory.ts";

const names = [
  "mainnet",
  "sepolia",
  "hoodi",
  "base",
  "baseSepolia",
  "optimism",
  "optimismSepolia",
  "unichain",
  "unichainSepolia",
  "arbitrum",
  "arbitrumSepolia",
  "polygon",
  "polygonAmoy",
  "bsc",
  "bscTestnet",
  "avalanche",
  "avalancheFuji",
  "gnosis",
  "linea",
  "lineaSepolia",
  "scroll",
  "mantle",
  "celo",
  "celoSepolia",
  "worldchain",
  "ink",
  "soneium",
  "zora",
  "katana",
  "berachain",
  "sonic",
  "monad",
  "hyperEvm",
  "plasma",
  "robinhood",
  "arc",
  "stable",
  "anvil",
] as const;

const ENS = chains.mainnet.contracts!.ensUniversalResolver!.address;

/** What viem says of a chain, in the words of this package. A field viem leaves out is left out. */
const ported = (chain: viem.Chain) => {
  const contracts: Record<string, { address: string; blockCreated: bigint }> = {};
  for (const name of ["multicall3", "ensUniversalResolver"] as const) {
    const contract = chain.contracts?.[name];
    if (contract !== undefined && "address" in contract && contract.blockCreated !== undefined) {
      // Linea and Berachain have a registry of their own, and a resolver that is not that of ENS
      if (name === "ensUniversalResolver" && contract.address.toLowerCase() !== ENS) continue;
      contracts[name] = {
        address: contract.address.toLowerCase(),
        blockCreated: BigInt(contract.blockCreated),
      };
    }
  }
  // viem says where a contract of the chain it settles on is by the id of that chain
  const onSource = (name: "portal" | "l1StandardBridge") => {
    const byChain = chain.contracts?.[name] as
      | { readonly [id: number]: { readonly address: string } }
      | undefined;
    return byChain?.[chain.sourceId ?? 0]?.address.toLowerCase() as Address.Address | undefined;
  };
  const portal = onSource("portal");
  const l1StandardBridge = onSource("l1StandardBridge");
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
    ...(portal === undefined || l1StandardBridge === undefined
      ? {}
      : { opStack: { portal, l1StandardBridge } }),
  };
};

/**
 * Where this package does not say what viem says. What a node can tell, a URL that answers and
 * the time between two blocks, is measured by `vp run verify:chains`. The names, the symbols and
 * the explorers are those of the documentation of each chain, or of `ethereum-lists/chains`.
 * `local` says what the library does with the answers read on the chain.
 */
const beside: Partial<Record<(typeof names)[number], Partial<Chain.Fields>>> = {
  // viem gives neither testnet a block time. Their slots are those of Ethereum.
  sepolia: { blockTime: Duration.seconds(12) },
  hoodi: { blockTime: Duration.seconds(12) },
  // viem names no parent chain. ethereum-lists does, as for the rollups below
  arbitrum: { sourceId: 1 },
  arbitrumSepolia: { sourceId: 11_155_111 },
  // measured: viem says 2 seconds
  polygon: { blockTime: Duration.millis(1500) },
  polygonAmoy: {
    // the node viem names alone times out on most `eth_getLogs`
    rpc: {
      http: [
        "https://polygon-amoy.gateway.tenderly.co",
        "https://polygon-amoy-bor-rpc.publicnode.com",
      ],
      webSocket: ["wss://polygon-amoy-bor-rpc.publicnode.com"],
    },
    blockTime: Duration.seconds(1),
  },
  bsc: {
    // the node viem names refuses most requests, and those of BNB Chain every `eth_getLogs`
    rpc: {
      http: ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.bnbchain.org"],
      webSocket: ["wss://bsc-rpc.publicnode.com"],
    },
    blockTime: Duration.millis(450),
  },
  bscTestnet: {
    rpc: {
      http: ["https://bsc-testnet-rpc.publicnode.com", "https://bsc-prebsc-dataseed.bnbchain.org"],
      webSocket: ["wss://bsc-testnet-rpc.publicnode.com"],
    },
    blockTime: Duration.millis(450),
  },
  avalanche: {
    // the nodes viem names take 100 blocks of logs in a request, here and on Fuji
    rpc: {
      http: [
        "https://avalanche-c-chain-rpc.publicnode.com",
        "https://api.avax.network/ext/bc/C/rpc",
      ],
      webSocket: ["wss://avalanche-c-chain-rpc.publicnode.com"],
    },
    explorers: [{ name: "SnowScan", url: "https://snowscan.xyz" }],
    blockTime: Duration.seconds(1),
  },
  avalancheFuji: {
    nativeCurrency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
    rpc: {
      http: [
        "https://avalanche-fuji-c-chain-rpc.publicnode.com",
        "https://api.avax-test.network/ext/bc/C/rpc",
      ],
      webSocket: [
        "wss://avalanche-fuji-c-chain-rpc.publicnode.com",
        "wss://api.avax-test.network/ext/bc/C/ws",
      ],
    },
    blockTime: Duration.millis(1500),
  },
  linea: {
    name: "Linea",
    // the WebSocket viem names does not open
    rpc: { http: ["https://rpc.linea.build"] },
    explorers: [{ name: "Lineascan", url: "https://lineascan.build" }],
    blockTime: Duration.seconds(9),
    sourceId: 1,
  },
  lineaSepolia: {
    name: "Linea Sepolia",
    rpc: { http: ["https://rpc.sepolia.linea.build"] },
    explorers: [{ name: "Lineascan", url: "https://sepolia.lineascan.build" }],
    blockTime: Duration.seconds(4),
    sourceId: 11_155_111,
  },
  scroll: {
    rpc: { http: ["https://rpc.scroll.io"] },
    blockTime: Duration.seconds(2),
    sourceId: 1,
  },
  mantle: {
    nativeCurrency: { name: "Mantle", symbol: "MNT", decimals: 18 },
    rpc: { http: ["https://rpc.mantle.xyz"], webSocket: ["wss://mantle-rpc.publicnode.com"] },
    explorers: [{ name: "Mantlescan", url: "https://mantlescan.xyz" }],
    blockTime: Duration.seconds(2),
    sourceId: 1,
  },
  celo: {
    rpc: { http: ["https://forno.celo.org"], webSocket: ["wss://celo-rpc.publicnode.com"] },
    explorers: [{ name: "Celoscan", url: "https://celoscan.io" }],
    sourceId: 1,
  },
  celoSepolia: {
    name: "Celo Sepolia",
    nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 },
    rpc: {
      http: [
        "https://celo-sepolia.gateway.tenderly.co",
        "https://forno.celo-sepolia.celo-testnet.org",
      ],
    },
    explorers: [{ name: "Blockscout", url: "https://celo-sepolia.blockscout.com" }],
    sourceId: 11_155_111,
  },
  ink: {
    rpc: {
      http: ["https://rpc-gel.inkonchain.com", "https://rpc-qnd.inkonchain.com"],
      webSocket: ["wss://rpc-qnd.inkonchain.com"],
    },
    blockTime: Duration.seconds(1),
  },
  soneium: { name: "Soneium" },
  zora: { rpc: { http: ["https://rpc.zora.energy"] } },
  katana: {
    explorers: [{ name: "KatanaScan", url: "https://katanascan.com" }],
    blockTime: Duration.seconds(1),
    sourceId: 1,
  },
  sonic: {
    explorers: [{ name: "SonicScan", url: "https://sonicscan.org" }],
    blockTime: Duration.millis(1700),
  },
  hyperEvm: {
    // the node viem names answers for any past block with the state of the latest one
    rpc: { http: ["https://hyperliquid-rpc.publicnode.com"] },
    blockTime: Duration.seconds(1),
  },
  robinhood: {
    rpc: {
      http: ["https://rpc.mainnet.chain.robinhood.com"],
      webSocket: ["wss://robinhood-rpc.publicnode.com"],
    },
    // viem names no block, and no parent chain
    contracts: { multicall3: { address: MULTICALL3, blockCreated: 0n } },
    sourceId: 1,
  },
  arc: {
    rpc: { http: ["https://rpc.mainnet.arc.io"], webSocket: ["wss://rpc.mainnet.arc.io"] },
    blockTime: Duration.millis(500),
  },
  stable: {
    // the WebSocket viem names refuses a page
    rpc: {
      http: ["https://rpc.stable.xyz", "https://stable-evm-rpc.publicnode.com"],
      webSocket: ["wss://stable-evm-rpc.publicnode.com"],
    },
  },
  // every anvil is chain 31337, and starts from nothing: its answers are kept per transport
  anvil: { local: true },
};

/** Where Multicall3 is in the state the chain started from. */
const fromTheStart: ReadonlyArray<Chain.Chain> = [
  chains.unichain,
  chains.unichainSepolia,
  chains.celoSepolia,
  chains.worldchain,
  chains.ink,
  chains.soneium,
  chains.katana,
  chains.berachain,
  chains.plasma,
  chains.robinhood,
  chains.arc,
];

describe("the chains of @ethect/core/chains", () => {
  it("are these", () => {
    assert.deepStrictEqual(Object.keys(chains).sort(), [...names].sort());
  });

  it.each(names)("%s says what viem says of it", (name) => {
    const chain = chains[name];
    assert.deepStrictEqual<Chain.Fields>({ ...chain }, { ...ported(viem[name]), ...beside[name] });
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

  it("have each an id of their own, and URLs that need no key", () => {
    const all = Object.values(chains);
    assert.strictEqual(new Set(all.map((chain) => chain.id)).size, all.length);
    for (const chain of all) {
      const { http, webSocket = [] } = chain.rpc;
      assert.isAbove(http.length, 0, chain.name);
      for (const [urls, protocol] of [
        [http, chain === chains.anvil ? "http:" : "https:"],
        [webSocket, chain === chains.anvil ? "ws:" : "wss:"],
      ] as const) {
        for (const url of urls.map((url) => new URL(url))) {
          assert.strictEqual(url.protocol, protocol, chain.name);
          assert.strictEqual(url.username + url.password + url.search, "", chain.name);
        }
      }
    }
  });

  it.each(names.filter((name) => name !== "anvil"))(
    "%s names its public node when hovered",
    (name) => {
      const source = readFileSync(new URL(`../src/chains/${name}.ts`, import.meta.url), "utf8");
      const { host } = new URL(chains[name].rpc.http[0]!);
      assert.include(source, `Given no transport, it is read at a public node: \`${host}\`.\n */`);
    },
  );

  it("have Multicall3 at its usual address, but for a local node, which has none", () => {
    for (const chain of Object.values(chains)) {
      if (chain === chains.anvil) {
        assert.isUndefined(chain.contracts, chain.name);
        continue;
      }
      const multicall3 = chain.contracts?.multicall3;
      assert.strictEqual(multicall3?.address, MULTICALL3, chain.name);
      // a block before which nothing is asked of it, or none
      assert.strictEqual(multicall3?.blockCreated === 0n, fromTheStart.includes(chain), chain.name);
    }
  });

  it("read the first block through a Multicall3 that is there from the start", () => {
    const { blockCreated } = chains.ink.contracts!.multicall3!;
    assert.isTrue(deployedAt(remember(blockCreated), "earliest"));
    assert.isTrue(deployedAt(remember(blockCreated), 0n));
    assert.isFalse(deployedAt(remember(chains.base.contracts!.multicall3!.blockCreated), 0n));
  });

  it("have explorers whose URL a path can follow", () => {
    for (const chain of Object.values(chains)) {
      if (chain === chains.anvil) continue;
      assert.match(chain.explorers?.[0]?.url ?? "", /^https:\/\/[^/]+$/, chain.name);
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
      [
        97, 1301, 43_113, 59_141, 80_002, 84_532, 421_614, 560_048, 11_142_220, 11_155_111,
        11_155_420,
      ],
    );
  });
});
