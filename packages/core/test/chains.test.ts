import { readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { Duration, Equal, Hash, Pipeable } from "effect";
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
  "gnosisChiado",
  "linea",
  "lineaSepolia",
  "scroll",
  "mantle",
  "mantleSepoliaTestnet",
  "celo",
  "celoSepolia",
  "worldchain",
  "worldchainSepolia",
  "ink",
  "inkSepolia",
  "soneium",
  "soneiumMinato",
  "zora",
  "zoraSepolia",
  "katana",
  "berachain",
  "berachainBepolia",
  "sonic",
  "sonicTestnet",
  "monad",
  "monadTestnet",
  "hyperEvm",
  "plasma",
  "plasmaTestnet",
  "robinhood",
  "robinhoodTestnet",
  "arc",
  "arcTestnet",
  "stable",
  "stableTestnet",
  "xLayer",
  "flare",
  "cronos",
  "rootstock",
  "rise",
  "morph",
  "sei",
  "fraxtal",
  "megaeth",
  "ronin",
  "pulsechain",
  "injective",
  "etherlink",
  "immutableZkEvm",
  "manta",
  "taiko",
  "opBNB",
  "kaia",
  "apeChain",
  "coreDao",
  "kava",
  "flowMainnet",
  "citrea",
  "fluent",
  "aurora",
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
    // viem ends some with a slash. Here a path follows the URL
    ...(explorer
      ? { explorers: [{ name: explorer.name, url: explorer.url.replace(/\/$/, "") }] }
      : {}),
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
const beside: Partial<
  Record<(typeof names)[number], { [Name in keyof Chain.Fields]?: Chain.Fields[Name] | undefined }>
> = {
  // viem gives neither testnet a block time. Their slots are those of Ethereum.
  sepolia: {
    blockTime: Duration.seconds(12),
    // the other one answers 429 after some thirty requests. This one is of who runs that of Hoodi
    rpc: { http: ["https://rpc.sepolia.ethpandaops.io"] },
  },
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
  arcTestnet: {
    // the other nodes viem names are those of providers
    rpc: { http: ["https://rpc.testnet.arc.io"], webSocket: ["wss://rpc.testnet.arc.io"] },
    blockTime: Duration.millis(500),
  },
  monadTestnet: {
    rpc: {
      http: ["https://testnet-rpc.monad.xyz"],
      webSocket: ["wss://testnet-rpc.monad.xyz"],
    },
    explorers: [{ name: "Monadscan", url: "https://testnet.monadscan.com" }],
    // the block of the receipt. viem names a later one
    contracts: { multicall3: { address: MULTICALL3, blockCreated: 6083n } },
  },
  berachainBepolia: {
    rpc: {
      http: ["https://bepolia.rpc.berachain.com"],
      webSocket: ["wss://bepolia.rpc.berachain.com"],
    },
  },
  inkSepolia: {
    rpc: {
      http: ["https://rpc-gel-sepolia.inkonchain.com", "https://rpc-qnd-sepolia.inkonchain.com"],
      webSocket: ["wss://rpc-qnd-sepolia.inkonchain.com"],
    },
    blockTime: Duration.seconds(1),
  },
  worldchainSepolia: {
    explorers: [{ name: "Worldscan", url: "https://sepolia.worldscan.org" }],
  },
  soneiumMinato: {
    rpc: {
      http: ["https://rpc.minato.soneium.org"],
      webSocket: ["wss://soneium-minato-rpc.publicnode.com"],
    },
  },
  zoraSepolia: {
    // viem gives the currency the name of the chain
    nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
    // the WebSocket viem names does not open
    rpc: { http: ["https://sepolia.rpc.zora.energy"] },
    explorers: [{ name: "Explorer", url: "https://sepolia.explorer.zora.energy" }],
  },
  plasmaTestnet: {
    rpc: {
      http: ["https://testnet-rpc.plasma.to"],
      webSocket: ["wss://testnet-rpc.plasma.to"],
    },
    explorers: [{ name: "PlasmaScan", url: "https://testnet.plasmascan.to" }],
    blockTime: Duration.seconds(1),
  },
  stableTestnet: {
    // the WebSocket viem names refuses a page
    rpc: {
      http: ["https://rpc.testnet.stable.xyz"],
      webSocket: ["wss://stable-testnet-evm-rpc.publicnode.com"],
    },
  },
  robinhoodTestnet: {
    rpc: {
      http: ["https://rpc.testnet.chain.robinhood.com"],
      webSocket: ["wss://robinhood-sepolia-rpc.publicnode.com"],
    },
    blockTime: Duration.millis(250),
    // viem names no block, and no parent chain
    contracts: { multicall3: { address: MULTICALL3, blockCreated: 2_065_766n } },
    sourceId: 11_155_111,
  },
  mantleSepoliaTestnet: {
    nativeCurrency: { name: "Sepolia Mantle", symbol: "MNT", decimals: 18 },
    explorers: [{ name: "Mantlescan", url: "https://sepolia.mantlescan.xyz" }],
    blockTime: Duration.seconds(2),
    sourceId: 11_155_111,
  },
  gnosisChiado: {
    nativeCurrency: { name: "Chiado xDAI", symbol: "XDAI", decimals: 18 },
    explorers: [{ name: "Blockscout", url: "https://gnosis-chiado.blockscout.com" }],
  },
  sonicTestnet: {
    // viem has the id of an earlier testnet. This node, which it names too, is on this one
    id: 14_601,
    rpc: {
      http: ["https://rpc.testnet.soniclabs.com"],
      webSocket: ["wss://rpc.testnet.soniclabs.com"],
    },
    explorers: [{ name: "SonicScan", url: "https://testnet.sonicscan.org" }],
    blockTime: Duration.millis(4500),
    contracts: { multicall3: { address: MULTICALL3, blockCreated: 12_810n } },
  },
  xLayer: {
    rpc: {
      http: ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com"],
      webSocket: ["wss://ws.xlayer.tech", "wss://xlayerws.okx.com"],
    },
    explorers: [{ name: "OKX Explorer", url: "https://web3.okx.com/explorer/xlayer" }],
    sourceId: 1,
  },
  flare: {
    rpc: {
      http: ["https://flare-api.flare.network/ext/C/rpc"],
      webSocket: ["wss://flare-api.flare.network/ext/C/ws"],
    },
    blockTime: Duration.millis(1100),
  },
  cronos: {
    // Cronos moved to cronos.com
    rpc: {
      http: ["https://evm.cronos.com"],
      webSocket: ["wss://cronos-evm-rpc.publicnode.com"],
    },
    explorers: [{ name: "Cronos Explorer", url: "https://explorer.cronos.com" }],
    blockTime: Duration.millis(500),
  },
  rootstock: {
    explorers: [{ name: "Rootstock Explorer", url: "https://explorer.rootstock.io" }],
    blockTime: Duration.seconds(30),
  },
  rise: {
    blockTime: Duration.seconds(1),
    // viem names no block, and no parent chain
    contracts: { multicall3: { address: MULTICALL3, blockCreated: 0n } },
    sourceId: 1,
    // read on the chain: its bridge and its messenger name them
    opStack: {
      portal: "0xad92fa18eb74e46db844240623124bf46589db4c" as Address.Address,
      l1StandardBridge: "0x553257678dd11a6668a92934aab005e420c6535a" as Address.Address,
    },
  },
  morph: {
    rpc: { http: ["https://rpc.morph.network"], webSocket: ["wss://rpc.morph.network"] },
    explorers: [{ name: "Morph Explorer", url: "https://explorer.morph.network" }],
    blockTime: Duration.millis(1700),
    sourceId: 1,
  },
  sei: {
    rpc: {
      http: ["https://evm-rpc.sei-apis.com"],
      webSocket: ["wss://evm-ws.sei-apis.com"],
    },
    blockTime: Duration.millis(470),
    contracts: { multicall3: { address: MULTICALL3, blockCreated: 79_351_444n } },
  },
  fraxtal: {
    rpc: { http: ["https://rpc.frax.com"], webSocket: ["wss://fraxtal-rpc.publicnode.com"] },
    explorers: [{ name: "Fraxscan", url: "https://fraxscan.com" }],
    contracts: { multicall3: { address: MULTICALL3, blockCreated: 0n } },
    // viem has its portal. Gas is paid in FRAX there, and `Deposit` is for ether
    opStack: undefined,
  },
  megaeth: {
    // the WebSocket viem names refuses `eth_blockNumber`
    rpc: { http: ["https://mainnet.megaeth.com/rpc"] },
    // the one viem names closes on 31 December 2026
    explorers: [{ name: "Blockscout", url: "https://megaeth.blockscout.com" }],
  },
  ronin: { blockTime: Duration.seconds(2), sourceId: 1 },
  pulsechain: {
    // the WebSocket viem names does not open
    rpc: {
      http: ["https://rpc.pulsechain.com"],
      webSocket: ["wss://pulsechain-rpc.publicnode.com"],
    },
    explorers: [{ name: "PulseScan", url: "https://scan.pulsechain.com" }],
  },
  injective: {
    blockTime: Duration.millis(600),
    // viem has no Multicall3 there, nor on Fluent
    contracts: { multicall3: { address: MULTICALL3, blockCreated: 127_255_206n } },
  },
  etherlink: {
    rpc: {
      http: ["https://node.mainnet.etherlink.com"],
      webSocket: ["wss://node.mainnet.etherlink.com"],
    },
    explorers: [{ name: "Etherlink Explorer", url: "https://explorer.etherlink.com" }],
    blockTime: Duration.millis(1500),
  },
  immutableZkEvm: {
    blockTime: Duration.seconds(2),
    // viem names another one, deployed later. The usual one is there too
    contracts: { multicall3: { address: MULTICALL3, blockCreated: 3_680_945n } },
  },
  manta: {
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpc: {
      http: ["https://pacific-rpc.manta.network/http"],
      webSocket: ["wss://pacific-rpc.manta.network/ws"],
    },
    blockTime: Duration.seconds(10),
    sourceId: 1,
  },
  taiko: {
    // the WebSocket viem names does not open
    rpc: {
      http: ["https://rpc.mainnet.taiko.xyz"],
      webSocket: ["wss://taiko-rpc.publicnode.com"],
    },
    explorers: [{ name: "Taikoscan", url: "https://taikoscan.io" }],
    blockTime: Duration.seconds(2),
    sourceId: 1,
  },
  opBNB: {
    rpc: {
      http: ["https://opbnb-mainnet-rpc.bnbchain.org"],
      webSocket: ["wss://opbnb-rpc.publicnode.com"],
    },
    // Etherscan no longer has this chain
    explorers: [{ name: "opBNBScan", url: "https://opbnbscan.com" }],
    blockTime: Duration.millis(250),
    // viem has its portal, on BNB Chain. Gas is paid in BNB there, and `Deposit` is for ether
    opStack: undefined,
  },
  kaia: {
    rpc: {
      http: ["https://public-en.node.kaia.io"],
      webSocket: ["wss://public-en.node.kaia.io/ws"],
    },
    blockTime: Duration.seconds(1),
  },
  apeChain: { blockTime: Duration.millis(800) },
  coreDao: {
    rpc: { http: ["https://rpc.coredao.org"], webSocket: ["wss://ws.coredao.org"] },
    explorers: [{ name: "CoreScan", url: "https://scan.coredao.org" }],
    blockTime: Duration.seconds(3),
  },
  kava: {
    rpc: { http: ["https://evm.kava.io"], webSocket: ["wss://wevm.kava.io"] },
    explorers: [{ name: "KavaScan", url: "https://kavascan.com" }],
    blockTime: Duration.millis(5700),
  },
  flowMainnet: {
    rpc: {
      http: ["https://mainnet.evm.nodes.onflow.org"],
      webSocket: ["wss://mainnet.evm.nodes.onflow.org"],
    },
    explorers: [{ name: "Flowscan", url: "https://evm.flowscan.io" }],
  },
  citrea: { blockTime: Duration.seconds(2) },
  fluent: {
    rpc: { http: ["https://rpc.fluent.xyz"], webSocket: ["wss://rpc.fluent.xyz"] },
    blockTime: Duration.seconds(1),
    contracts: { multicall3: { address: MULTICALL3, blockCreated: 754_598n } },
    sourceId: 1,
  },
  aurora: {
    rpc: { http: ["https://mainnet.aurora.dev"], webSocket: ["wss://mainnet.aurora.dev"] },
    explorers: [{ name: "Aurora Explorer", url: "https://explorer.aurora.dev" }],
    blockTime: Duration.millis(590),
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
  chains.arcTestnet,
  chains.berachainBepolia,
  chains.inkSepolia,
  chains.worldchainSepolia,
  chains.soneiumMinato,
  chains.plasmaTestnet,
  chains.rise,
  chains.fraxtal,
  chains.megaeth,
];

describe("the chains of @ethect/core/chains", () => {
  it("are these", () => {
    assert.deepStrictEqual(Object.keys(chains).sort(), [...names].sort());
  });

  it.each(names)("%s says what viem says of it", (name) => {
    const chain = chains[name];
    const said = Object.entries({ ...ported(viem[name]), ...beside[name] });
    // a field that is `undefined` beside is one that viem has and this package has not
    const fields = Object.fromEntries(said.filter(([, value]) => value !== undefined));
    assert.deepStrictEqual<unknown>({ ...chain }, { ...fields, ...Pipeable.Prototype });
  });

  it.each(names)("%s is plain data that pipes", (name) => {
    const chain = chains[name];
    assert.strictEqual(
      chain.pipe((given) => given.id),
      chain.id,
    );
    // a copy of it is one too, and equal to it
    const copy = { ...chain };
    assert.deepStrictEqual(copy, chain);
    assert.isTrue(Equal.equals(copy, chain));
    assert.strictEqual(Hash.hash(copy), Hash.hash(chain));
    assert.strictEqual(
      copy.pipe((given) => given.id),
      chain.id,
    );
    // `pipe` is all it has that is no data, and JSON leaves it out
    const data = { ...chain, pipe: undefined, blockTime: undefined };
    assert.doesNotThrow(() => structuredClone(data));
    assert.notInclude(
      Object.keys(JSON.parse(JSON.stringify({ ...chain, contracts: null }))),
      "pipe",
    );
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
    "%s says which node it names when hovered",
    (name) => {
      const source = readFileSync(new URL(`../src/chains/${name}.ts`, import.meta.url), "utf8");
      const { host } = new URL(chains[name].rpc.http[0]!);
      const asks = `\`Transport.http()\` asks \`${host}\`, a public node.\n`;
      // the last words, but for a chain that ends, which says when
      assert.isTrue(
        [`${asks} */`, `${asks} *\n * @deprecated `].some((words) => source.includes(words)),
      );
    },
  );

  it("have Multicall3 at its usual address, but where there is none", () => {
    for (const chain of Object.values(chains)) {
      if (chain === chains.anvil || chain === chains.citrea) {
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
      assert.match(chain.explorers?.[0]?.url ?? "", /^https:\/\/[^?#]*[^?#/]$/, chain.name);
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
        97, 1301, 1946, 2201, 4801, 5003, 9746, 10_143, 10_200, 14_601, 43_113, 46_630, 59_141,
        80_002, 80_069, 84_532, 421_614, 560_048, 763_373, 5_042_002, 11_142_220, 11_155_111,
        11_155_420, 999_999_999,
      ],
    );
  });
});
