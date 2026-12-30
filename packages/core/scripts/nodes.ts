/**
 * The public nodes the `verify-*` scripts ask, how they are asked, and how what they said is
 * reported. The scripts only read.
 *
 * `ETHECT_RPC_<id>` gives other nodes for a chain, separated by commas, and they are asked
 * first. Only the host of a node is printed: a URL may hold a key.
 */
import type { Chain } from "../src/chain/Chain.ts";
import * as chains from "../src/chains.ts";

/** What a node answered, or why there is no answer. */
export type Answer<A> =
  | { readonly ok: true; readonly value: A }
  | {
      readonly ok: false;
      readonly why: string;
      /** Whether the node read the request and answered with an error, as it does to a revert. */
      readonly refused?: boolean;
      /** What a call reverted with. */
      readonly data?: unknown;
    };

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
    const status = `HTTP ${response.status}`;
    // asked too much: whatever it writes is not about the request
    if (response.status === 429) return { ok: false, why: status };
    // some nodes refuse a request with a status of HTTP, and say why in the body
    const body = (await response.json().catch(() => undefined)) as
      | {
          readonly result?: unknown;
          readonly error?: {
            readonly code: number;
            readonly message: string;
            readonly data?: unknown;
          };
        }
      | undefined;
    if (typeof body?.error?.code === "number") {
      const { code, message, data } = body.error;
      return { ok: false, why: `${code} ${message}`.slice(0, 120), refused: true, data };
    }
    if (!response.ok || body?.result === undefined) return { ok: false, why: status };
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
 * Public nodes to ask after the ones a chain names. Most keep old state, where those of the chain
 * prove nothing: on Arbitrum One, Multicall3 was deployed before Nitro, and a Nitro node alone has no
 * state there. Sepolia has one because every test network that settles there is checked on it at once,
 * which is too much for one node.
 */
const OTHERS: Readonly<Record<number, ReadonlyArray<string>>> = {
  [chains.arbitrum.id]: ["https://arbitrum-one.public.blastapi.io"],
  [chains.arbitrumSepolia.id]: ["https://arbitrum-sepolia.drpc.org"],
  [chains.arcTestnet.id]: ["https://rpc.drpc.testnet.arc.io"],
  [chains.bscTestnet.id]: ["https://bsc-testnet-dataseed.bnbchain.org"],
  [chains.celoSepolia.id]: ["https://celo-sepolia.drpc.org"],
  [chains.coreDao.id]: ["https://rpcar.coredao.org"],
  [chains.kava.id]: ["https://kava.drpc.org"],
  [chains.robinhood.id]: ["https://robinhood.drpc.org"],
  [chains.sepolia.id]: ["https://ethereum-sepolia-rpc.publicnode.com"],
  [chains.stable.id]: ["https://stable-mainnet.rpc.sentio.xyz"],
};

/** The nodes asked for a chain: the ones of the environment, its public URLs, the others. */
export const nodesOf = (chain: Chain): ReadonlyArray<string> => [
  ...(process.env[`ETHECT_RPC_${chain.id}`]?.split(",").filter((url) => url !== "") ?? []),
  ...chain.rpc.http,
  ...(OTHERS[chain.id] ?? []),
];

/** What the first node that can say it says. When none can, why each of them could not. */
export const firstOf = async <A>(
  nodes: ReadonlyArray<string>,
  say: (url: string) => Promise<Answer<A>>,
): Promise<Answer<A>> => {
  const why: Array<string> = [];
  for (const url of nodes) {
    const answer = await say(url);
    if (answer.ok) return answer;
    why.push(`${hostOf(url)}: ${answer.why}`);
  }
  return { ok: false, why: why.join("; ") };
};

/** One line of the report: `failed` says that the check does not pass. */
export interface Line {
  readonly text: string;
  readonly failed: boolean;
}

/** A check, made once more when it fails: a public node refuses a request now and then. */
export const twice = async (check: () => Promise<Line>): Promise<Line> => {
  const line = await check();
  if (!line.failed) return line;
  await new Promise((resolve) => setTimeout(resolve, 5000));
  return check();
};

/**
 * Checks the chains, prints what was found in their order, and fails the run when a line did. Each
 * chain has nodes of its own, so all of them are checked at once.
 */
export const report = async (
  checked: ReadonlyArray<Chain>,
  verify: (chain: Chain) => Promise<ReadonlyArray<Line>>,
  confirmed: string,
): Promise<void> => {
  let failures = 0;
  const reports = checked.map((chain) => ({ chain, found: verify(chain) }));
  for (const { chain, found } of reports) {
    const lines = await found;
    console.log(`${chain.name} (${chain.id})`);
    for (const { text, failed } of lines) {
      console.log(`  ${text}`);
      if (failed) failures++;
    }
  }
  if (failures > 0) {
    console.log(`\n${failures} of the facts above could not be confirmed.`);
    process.exitCode = 1;
  } else console.log(`\n${confirmed}`);
};
