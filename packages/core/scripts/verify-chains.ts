/**
 * Checks what `@ethect/core/chains` says of each chain against a node of that chain.
 *
 *   vp run @ethect/core#verify:chains
 *   node packages/core/scripts/verify-chains.ts
 *
 * For each chain that has a public URL:
 *
 * - the node is on that chain (`eth_chainId`);
 * - each contract has no code in the block before its `blockCreated`, and has code in it
 *   (`eth_getCode` at both blocks). The reader trusts this: it asks Multicall3 nothing before
 *   that block, and does not ask whether it is there from that block on;
 * - the time between blocks, measured over the last thousand, is near the `blockTime` of the
 *   chain. The block time only sets how often a watcher asks before it has seen two blocks.
 *
 * A node that keeps no old state cannot answer `eth_getCode` at an old block: the next node of
 * the chain is asked. When none can answer, the contract is reported as not verified, and the
 * check fails as it does for a wrong block: nothing was proved. `ETHECT_RPC_<id>` gives other
 * nodes for a chain, separated by commas, and they are asked first:
 *
 *   ETHECT_RPC_1=https://an-archive-node.example node packages/core/scripts/verify-chains.ts
 *
 * Only the host of a node is printed: a URL may hold a key.
 */
import { Duration } from "effect";
import type { Chain, Deployment } from "../src/chain/Chain.ts";
import * as chains from "../src/chains.ts";

/** What a node answered, or why there is no answer. */
type Answer<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly why: string };

let requests = 0;

const ask = async (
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
      readonly error?: { readonly code: number; readonly message: string };
    };
    if (body.error !== undefined)
      return { ok: false, why: `${body.error.code} ${body.error.message}`.slice(0, 120) };
    return { ok: true, value: body.result };
  } catch (cause) {
    return { ok: false, why: cause instanceof Error ? cause.message : String(cause) };
  }
};

const hex = (value: bigint): string => `0x${value.toString(16)}`;

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return "a node";
  }
};

/**
 * Public nodes that keep old state, for the chains whose own public URL keeps none. On
 * Arbitrum One, Multicall3 was deployed before Nitro: a Nitro node alone has no state there.
 */
const ARCHIVES: Readonly<Record<number, ReadonlyArray<string>>> = {
  [chains.arbitrum.id]: ["https://arbitrum-one.public.blastapi.io"],
  [chains.arbitrumSepolia.id]: ["https://arbitrum-sepolia.drpc.org"],
};

/** The nodes asked for a chain: the ones of the environment, its public URLs, the archives. */
const nodesOf = (chain: Chain): ReadonlyArray<string> => [
  ...(process.env[`ETHECT_RPC_${chain.id}`]?.split(",").filter((url) => url !== "") ?? []),
  ...chain.rpc.http,
  ...(ARCHIVES[chain.id] ?? []),
];

/** One line of the report: `failed` says that the check does not pass. */
interface Line {
  readonly text: string;
  readonly failed: boolean;
}

/** Whether there is code at an address in a block, as one node says it. */
const codeAt = async (url: string, deployment: Deployment, block: bigint) => {
  const answer = await ask(url, "eth_getCode", [deployment.address, hex(block)]);
  if (!answer.ok) return answer;
  if (typeof answer.value !== "string") return { ok: false as const, why: "not a string" };
  return { ok: true as const, value: answer.value !== "0x" };
};

/** A contract against the first node that can say what was there at both blocks. */
const deployment = async (
  name: string,
  given: Deployment,
  nodes: ReadonlyArray<string>,
): Promise<Line> => {
  const label = `${name.padEnd(22)}created in ${String(given.blockCreated).padEnd(10)}`;
  const unanswered: Array<string> = [];
  for (const url of nodes) {
    const before = await codeAt(url, given, given.blockCreated - 1n);
    const at = before.ok ? await codeAt(url, given, given.blockCreated) : before;
    if (!before.ok || !at.ok) {
      unanswered.push(`${hostOf(url)}: ${!before.ok ? before.why : !at.ok ? at.why : ""}`);
      continue;
    }
    if (before.value)
      return { text: `${label}WRONG: there is code one block before`, failed: true };
    if (!at.value) return { text: `${label}WRONG: there is no code in that block`, failed: true };
    return { text: `${label}verified at ${hostOf(url)}`, failed: false };
  }
  return { text: `${label}NOT VERIFIED (${unanswered.join("; ")})`, failed: true };
};

const SPAN = 1000n;

/** The seconds between two blocks, over the last `SPAN` of them. */
const pace = async (url: string): Promise<Answer<number>> => {
  const timeOf = async (block: string): Promise<Answer<readonly [bigint, bigint]>> => {
    const answer = await ask(url, "eth_getBlockByNumber", [block, false]);
    if (!answer.ok) return answer;
    const header = answer.value as { readonly number?: string; readonly timestamp?: string } | null;
    if (typeof header?.number !== "string" || typeof header.timestamp !== "string")
      return { ok: false, why: `no block ${block}` };
    return { ok: true, value: [BigInt(header.number), BigInt(header.timestamp)] };
  };
  const last = await timeOf("latest");
  if (!last.ok) return last;
  const span = last.value[0] < SPAN ? last.value[0] : SPAN;
  if (span === 0n) return { ok: false, why: "one block" };
  const first = await timeOf(hex(last.value[0] - span));
  if (!first.ok) return first;
  return { ok: true, value: Number(last.value[1] - first.value[1]) / Number(span) };
};

/**
 * A measure is the block time of a chain when it is within a half of it. The time between
 * blocks is not one number: Arbitrum makes a block when there is a transaction, and a
 * timestamp is in whole seconds.
 */
const near = (measured: number, said: number): boolean => Math.abs(measured - said) <= said / 2;

const blocks = async (chain: Chain, url: string): Promise<Line> => {
  const label = "blocks".padEnd(22);
  const measured = await pace(url);
  if (!measured.ok) return { text: `${label}NOT MEASURED (${measured.why})`, failed: true };
  const every = `one every ${measured.value.toFixed(2)} s`;
  if (chain.blockTime === undefined)
    return { text: `${label}${every}, and the chain says nothing`, failed: false };
  const said = Duration.toMillis(chain.blockTime) / 1000;
  return near(measured.value, said)
    ? { text: `${label}${every}, the chain says ${said} s`, failed: false }
    : { text: `${label}WRONG: ${every}, the chain says ${said} s`, failed: true };
};

/** The first node of a chain that says it is on it. */
const nodeOf = async (chain: Chain, nodes: ReadonlyArray<string>): Promise<Answer<string>> => {
  const why: Array<string> = [];
  for (const url of nodes) {
    const answer = await ask(url, "eth_chainId", []);
    if (answer.ok && Number(answer.value) === chain.id) return { ok: true, value: url };
    why.push(`${hostOf(url)}: ${answer.ok ? `on chain ${Number(answer.value)}` : answer.why}`);
  }
  return { ok: false, why: why.join("; ") };
};

const verify = async (chain: Chain): Promise<ReadonlyArray<Line>> => {
  const nodes = nodesOf(chain);
  if (nodes.length === 0) return [{ text: "no public URL: nothing to ask", failed: false }];
  const node = await nodeOf(chain, nodes);
  if (!node.ok) return [{ text: `NO NODE (${node.why})`, failed: true }];
  // the node that answered `eth_chainId` first, then the others
  const ordered = [node.value, ...nodes.filter((url) => url !== node.value)];
  const lines: Array<Line> = [];
  for (const [name, given] of Object.entries(chain.contracts ?? {}))
    if (given !== undefined) lines.push(await deployment(name, given, ordered));
  lines.push(await blocks(chain, node.value));
  return lines;
};

let failures = 0;
for (const chain of Object.values(chains)) {
  // a local node has nothing that was deployed in a block known beforehand
  if (chain.id === chains.anvil.id) continue;
  const lines = await verify(chain);
  console.log(`${chain.name} (${chain.id})`);
  for (const line of lines) {
    console.log(`  ${line.text}`);
    if (line.failed) failures++;
  }
}

if (failures > 0) {
  console.log(`\n${failures} of the facts above could not be confirmed.`);
  process.exitCode = 1;
} else console.log("\nEvery fact above was confirmed.");
