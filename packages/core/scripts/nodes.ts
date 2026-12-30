/**
 * The public nodes the `verify-*` scripts ask, and how they are asked. They only read.
 *
 * `ETHECT_RPC_<id>` gives other nodes for a chain, separated by commas, and they are asked
 * first. Only the host of a node is printed: a URL may hold a key.
 */
import type { Chain } from "../src/chain/Chain.ts";
import * as chains from "../src/chains.ts";

/** What a node answered, or why there is no answer. `data` is what a call reverted with. */
export type Answer<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly why: string; readonly data?: unknown };

let requests = 0;

export const ask = async (
  url: string,
  method: string,
  params: ReadonlyArray<unknown>,
): Promise<Answer<unknown>> => {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++requests, method, params }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return { ok: false, why: `HTTP ${response.status}` };
    const body = (await response.json()) as {
      readonly result?: unknown;
      readonly error?: { readonly code: number; readonly message: string; readonly data?: unknown };
    };
    if (body.error !== undefined) {
      const { code, message, data } = body.error;
      return { ok: false, why: `${code} ${message}`.slice(0, 120), data };
    }
    return { ok: true, value: body.result };
  } catch (cause) {
    return { ok: false, why: cause instanceof Error ? cause.message : String(cause) };
  }
};

export const hex = (value: bigint): string => `0x${value.toString(16)}`;

export const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return "a node";
  }
};

/**
 * Public nodes that keep old state, for the chains whose own public URLs prove nothing. On
 * Arbitrum One, Multicall3 was deployed before Nitro: a Nitro node alone has no state there.
 */
const ARCHIVES: Readonly<Record<number, ReadonlyArray<string>>> = {
  [chains.arbitrum.id]: ["https://arbitrum-one.public.blastapi.io"],
  [chains.arbitrumSepolia.id]: ["https://arbitrum-sepolia.drpc.org"],
  [chains.arcTestnet.id]: ["https://rpc.drpc.testnet.arc.io"],
  [chains.bscTestnet.id]: ["https://bsc-testnet-dataseed.bnbchain.org"],
  [chains.celoSepolia.id]: ["https://celo-sepolia.drpc.org"],
  [chains.coreDao.id]: ["https://rpcar.coredao.org"],
  [chains.kava.id]: ["https://kava.drpc.org"],
  [chains.robinhood.id]: ["https://robinhood.drpc.org"],
  [chains.stable.id]: ["https://stable-mainnet.rpc.sentio.xyz"],
};

/** The nodes asked for a chain: the ones of the environment, its public URLs, the archives. */
export const nodesOf = (chain: Chain): ReadonlyArray<string> => [
  ...(process.env[`ETHECT_RPC_${chain.id}`]?.split(",").filter((url) => url !== "") ?? []),
  ...chain.rpc.http,
  ...(ARCHIVES[chain.id] ?? []),
];

/** The first node of a chain that says it is on it. */
export const nodeOf = async (
  chain: Chain,
  nodes: ReadonlyArray<string>,
): Promise<Answer<string>> => {
  const why: Array<string> = [];
  for (const url of nodes) {
    const answer = await ask(url, "eth_chainId", []);
    if (answer.ok && Number(answer.value) === chain.id) return { ok: true, value: url };
    why.push(`${hostOf(url)}: ${answer.ok ? `on chain ${Number(answer.value)}` : answer.why}`);
  }
  return { ok: false, why: why.join("; ") };
};
