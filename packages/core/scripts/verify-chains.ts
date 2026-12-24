/**
 * Checks what `@ethect/core/chains` says of each chain against a node of that chain.
 *
 *   vp run @ethect/core#verify:chains
 *   node packages/core/scripts/verify-chains.ts
 *
 * For each chain that has a public URL:
 *
 * - every public URL it names answers, and is on that chain (`eth_chainId`), over HTTP and over
 *   a WebSocket;
 * - each contract was deployed in its `blockCreated`. The reader trusts this: it asks Multicall3
 *   nothing before that block, and does not ask whether it is there from that block on. One of
 *   these proves it:
 *   - there is no code in the block before, and there is in it (`eth_getCode` at both blocks);
 *   - the receipt of a transaction of that block says that it created the contract. A node that
 *     keeps no old state still has it;
 *   - for a contract that is there from block 0, there is code in block 0, on a node that knows
 *     the past: the account that sent the last transaction had sent none at block 0;
 * - the time between blocks, measured over the last thousand, is near the `blockTime` of the
 *   chain. The block time only sets how often a watcher asks before it has seen two blocks.
 *
 * When a node can prove none of them, the next node of the chain is asked. When none can answer, the contract is reported as not verified, and the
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
 * Public nodes that keep old state, for the chains whose own public URLs prove nothing. On
 * Arbitrum One, Multicall3 was deployed before Nitro: a Nitro node alone has no state there.
 */
const ARCHIVES: Readonly<Record<number, ReadonlyArray<string>>> = {
  [chains.arbitrum.id]: ["https://arbitrum-one.public.blastapi.io"],
  [chains.arbitrumSepolia.id]: ["https://arbitrum-sepolia.drpc.org"],
  [chains.celoSepolia.id]: ["https://celo-sepolia.drpc.org"],
  [chains.polygonAmoy.id]: ["https://polygon-amoy.gateway.tenderly.co"],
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
const codeAt = async (
  url: string,
  { address }: Deployment,
  block: bigint,
): Promise<Answer<boolean>> => {
  const answer = await ask(url, "eth_getCode", [address, hex(block)]);
  if (!answer.ok) return answer;
  return typeof answer.value === "string"
    ? { ok: true, value: answer.value !== "0x" }
    : { ok: false, why: "not a string" };
};

/** What is read of a transaction in a block. */
interface Sent {
  readonly hash: string;
  readonly from: string;
  readonly to?: string | null;
}

/** The transactions of a block. */
const transactionsOf = async (url: string, block: string): Promise<Answer<ReadonlyArray<Sent>>> => {
  const answer = await ask(url, "eth_getBlockByNumber", [block, true]);
  if (!answer.ok) return answer;
  const { transactions } = (answer.value ?? {}) as { readonly transactions?: ReadonlyArray<Sent> };
  return transactions === undefined
    ? { ok: false, why: `no block ${block}` }
    : { ok: true, value: transactions };
};

/** Whether a transaction of the block created the contract, as its receipt says. */
const createdIn = async (url: string, { address, blockCreated }: Deployment): Promise<boolean> => {
  const sent = await transactionsOf(url, hex(blockCreated));
  if (!sent.ok) return false;
  for (const { hash, to } of sent.value) {
    if (to !== null && to !== undefined) continue;
    const answer = await ask(url, "eth_getTransactionReceipt", [hash]);
    const receipt = (answer.ok ? answer.value : null) as {
      readonly contractAddress?: string | null;
      readonly status?: string;
    } | null;
    if (receipt?.contractAddress?.toLowerCase() === address && receipt.status === "0x1")
      return true;
  }
  return false;
};

/**
 * Whether a node knows the state of block 0, and does not answer with the one of today: nobody
 * had sent a transaction there. Who sent the last one is asked, since they have sent some now.
 */
const knowsGenesis = async (url: string): Promise<boolean> => {
  const sent = await transactionsOf(url, "latest");
  const last = sent.ok ? sent.value.at(-1) : undefined;
  if (last === undefined) return false;
  const [now, then] = await Promise.all(
    ["latest", "0x0"].map((block) => ask(url, "eth_getTransactionCount", [last.from, block])),
  );
  return now!.ok && then!.ok && Number(now!.value) > 0 && Number(then!.value) === 0;
};

/** How one node proves where a contract was deployed, `false` when it proves it was not there. */
const proofOf = async (url: string, given: Deployment): Promise<Answer<string | false>> => {
  const at = await codeAt(url, given, given.blockCreated);
  if (given.blockCreated === 0n) {
    if (!at.ok) return at;
    if (!(await knowsGenesis(url))) return { ok: false, why: "does not know block 0" };
    return { ok: true, value: at.value && "in the state of block 0" };
  }
  if (at.ok && !at.value) return { ok: true, value: false };
  const before = await codeAt(url, given, given.blockCreated - 1n);
  if (at.ok && before.ok && !before.value) return { ok: true, value: "by the code before and at" };
  if (await createdIn(url, given)) return { ok: true, value: "by the receipt" };
  // code in the block before, and nothing that created it in this one: it was there already
  return before.ok ? { ok: true, value: false } : before;
};

/** A contract against the first node that can say where it was deployed. */
const deployment = async (
  name: string,
  given: Deployment,
  nodes: ReadonlyArray<string>,
): Promise<Line> => {
  const label = `${name.padEnd(22)}created in ${String(given.blockCreated).padEnd(10)}`;
  const unanswered: Array<string> = [];
  for (const url of nodes) {
    const proof = await proofOf(url, given);
    if (!proof.ok) unanswered.push(`${hostOf(url)}: ${proof.why}`);
    else if (proof.value === false)
      return { text: `${label}WRONG: not in that block, says ${hostOf(url)}`, failed: true };
    else return { text: `${label}verified ${proof.value}, ${hostOf(url)}`, failed: false };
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

/** The id of the chain a WebSocket is on. */
const chainIdOver = (url: string): Promise<Answer<unknown>> =>
  new Promise((resolve) => {
    const socket = new WebSocket(url);
    const done = (answer: Answer<unknown>) => {
      clearTimeout(late);
      socket.close();
      resolve(answer);
    };
    const late = setTimeout(() => done({ ok: false, why: "no answer in 20 s" }), 20_000);
    socket.onopen = () =>
      socket.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }));
    socket.onmessage = ({ data }) => {
      const { result, error } = JSON.parse(String(data)) as {
        readonly result?: unknown;
        readonly error?: { readonly message: string };
      };
      done(error === undefined ? { ok: true, value: result } : { ok: false, why: error.message });
    };
    socket.onerror = () => done({ ok: false, why: "does not open" });
  });

/** Whether a URL is of a node of the chain. */
const reach = async (chain: Chain, url: string): Promise<Line & { readonly url: string }> => {
  const answer = url.startsWith("ws") ? await chainIdOver(url) : await ask(url, "eth_chainId", []);
  const label = "node".padEnd(22);
  if (!answer.ok)
    return { url, text: `${label}NO ANSWER from ${hostOf(url)} (${answer.why})`, failed: true };
  const id = Number(answer.value);
  return id === chain.id
    ? { url, text: `${label}${url.split(":")[0]}, ${hostOf(url)}`, failed: false }
    : { url, text: `${label}WRONG: ${hostOf(url)} is on chain ${id}`, failed: true };
};

const verify = async (chain: Chain): Promise<ReadonlyArray<Line>> => {
  const named = [...chain.rpc.http, ...(chain.rpc.webSocket ?? [])];
  const reached = await Promise.all(
    [...new Set([...nodesOf(chain), ...named])].map((url) => reach(chain, url)),
  );
  // only a URL the chain names is a fact of it: another node may be down
  const lines: Array<Line> = reached.filter(({ url, failed }) => named.includes(url) || !failed);
  const nodes = reached
    .filter(({ url, failed }) => !failed && url.startsWith("http"))
    .map(({ url }) => url);
  if (nodes.length === 0) return [...lines, { text: "NO NODE to ask the rest", failed: true }];
  const contracts = Object.entries(chain.contracts ?? {}).flatMap(([name, given]) =>
    given === undefined ? [] : [deployment(name, given, nodes)],
  );
  return [...lines, ...(await Promise.all([...contracts, blocks(chain, nodes[0]!)]))];
};

let failures = 0;
// a local node has nothing that was deployed in a block known beforehand
const all = Object.values(chains).filter((chain) => chain.id !== chains.anvil.id);
// each chain has nodes of its own: they are asked at once, and reported in order
const reports = all.map((chain) => ({ chain, lines: verify(chain) }));
for (const { chain, lines: pending } of reports) {
  const lines = await pending;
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
