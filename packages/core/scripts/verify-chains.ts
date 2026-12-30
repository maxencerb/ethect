/**
 * Checks what `@ethect/core/chains` says of each chain against a node of that chain.
 *
 *   vp run @ethect/core#verify:chains
 *   node packages/core/scripts/verify-chains.ts
 *   node packages/core/scripts/verify-chains.ts ink inkSepolia
 *
 * With names, those chains alone are checked. For each chain that has a public URL:
 *
 * - every public URL it names answers, and is on that chain (`eth_chainId`);
 * - a WebSocket is opened as a page opens it, with an `Origin`. It gives the latest block, then
 *   the new ones, and is still open after 45 seconds;
 * - each contract was deployed in its `blockCreated`. The reader trusts this: it asks Multicall3
 *   nothing before that block, and does not ask whether it is there from that block on. One of
 *   these proves it:
 *   - there is no code in the block before, and there is in it (`eth_getCode` at both blocks);
 *   - the receipt of a transaction of that block says that it created the contract. A node that
 *     keeps no old state still has it;
 *   - for a contract that is there from block 0, there is code in block 0, on a node that knows
 *     the past: the account that sent the last transaction had sent none at block 0, or one;
 *   - where no public node keeps that much (`CREATED_BY`), the explorer of the chain names the
 *     block of the transaction that created it;
 * - for a chain of the OP Stack, the portal and the bridge it names are its own: read on the
 *   chain it settles on, from the portal to the SystemConfig, which names both back and says
 *   which chain they are of. An older one does not say it: then the bridge of the chain itself
 *   has to name the one that is here;
 * - the time between blocks, measured over a day of them, is the `blockTime` of the chain within
 *   15 %, or within a half for the chains of `MOVING`. The block time only sets how often a
 *   watcher asks before it has seen two blocks.
 *
 * When a node can prove nothing, the next node of the chain is asked. When none can, all of them
 * are asked once more, since a public node refuses a request now and then. Then the fact is
 * reported as not verified, and the check fails as it does for a wrong one. `ETHECT_RPC_<id>`
 * gives other nodes for a chain, separated by commas, and they are asked first:
 *
 *   ETHECT_RPC_1=https://an-archive-node.example node packages/core/scripts/verify-chains.ts
 *
 * Only the host of a node is printed: a URL may hold a key.
 */
import { Duration } from "effect";
import type { Chain, Deployment, OpStackContracts } from "../src/chain/Chain.ts";
import * as chains from "../src/chains.ts";
import { type Answer, ask, hex, hostOf, nodesOf } from "./nodes.ts";

/** The chains whose pace follows the traffic: a day of blocks is half, or twice, as long as another. */
const MOVING: ReadonlySet<number> = new Set(
  [
    chains.apeChain,
    chains.arbitrum,
    chains.arbitrumSepolia,
    chains.avalanche,
    chains.avalancheFuji,
    chains.etherlink,
    chains.linea,
    chains.lineaSepolia,
    chains.robinhood,
    chains.robinhoodTestnet,
    chains.sonic,
    chains.sonicTestnet,
  ].map((chain) => chain.id),
);

/** One line of the report: `failed` says that the check does not pass. */
interface Line {
  readonly text: string;
  readonly failed: boolean;
}

const pause = (millis: number) => new Promise<void>((resolve) => setTimeout(resolve, millis));

/** A check, made once more when it fails: a public node refuses a request now and then. */
const twice = async (check: () => Promise<Line>): Promise<Line> => {
  const line = await check();
  if (!line.failed) return line;
  await pause(5000);
  return check();
};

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
 * An account that sent one of the last transactions of the chain, and more than one in all. A testnet
 * has empty blocks, and some chains put one of an address of their own in each, which counts none.
 */
const lastSender = async (url: string): Promise<string | undefined> => {
  const latest = await ask(url, "eth_blockNumber", []);
  if (!latest.ok) return undefined;
  const head = Number(latest.value);
  const still = new Set<string>();
  for (let back = 0; back <= Math.min(head, 4096); back = back * 2 || 1) {
    const sent = await transactionsOf(url, hex(BigInt(head - back)));
    const from = sent.ok ? sent.value.at(-1)?.from : undefined;
    if (from === undefined || still.has(from)) continue;
    const count = await ask(url, "eth_getTransactionCount", [from, "latest"]);
    if (count.ok && Number(count.value) > 1) return from;
    still.add(from);
  }
  return undefined;
};

/**
 * Whether a node knows the state of block 0, and does not answer with the one of today: nobody
 * had sent more than one transaction there, which is that of the block itself on some chains. Who
 * sent the last one is asked, since they have sent some now.
 */
const knowsGenesis = async (url: string): Promise<boolean> => {
  const from = await lastSender(url);
  if (from === undefined) return false;
  const then = await ask(url, "eth_getTransactionCount", [from, "0x0"]);
  return then.ok && Number(then.value) <= 1;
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

/**
 * The transactions that created Multicall3 where no public node has the block any more, nor the
 * receipt. The one that starts with `0x0747` was signed beforehand: it is the same on most chains.
 */
const CREATED_BY: Readonly<Record<number, string>> = {
  [chains.sei.id]: "0xc989b6643630ba660e383bf6dbab43a2dd0aedd3e75fed0d7ba563f4aba4821d",
  [chains.stableTestnet.id]: "0x07471adfe8f4ec553c1199f495be97fc8be8e0626ae307281c22534460184ed1",
};

/** Whether the explorer of a chain says that `hash` is a transaction of `block`. */
const explored = async (chain: Chain, hash: string, block: bigint): Promise<Answer<boolean>> => {
  const url = `${chain.explorers?.[0]?.url}/tx/${hash}`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    const named = (await response.text()).match(/\/block\/\d+/g);
    if (!response.ok || named === null)
      return { ok: false, why: `no transaction in HTTP ${response.status}` };
    return { ok: true, value: named.every((path) => path === `/block/${block}`) };
  } catch (cause) {
    return { ok: false, why: cause instanceof Error ? cause.message : String(cause) };
  }
};

/** A contract against the first node that can say where it was deployed, or the explorer. */
const deployment = async (
  chain: Chain,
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
  const hash = name === "multicall3" ? CREATED_BY[chain.id] : undefined;
  if (hash !== undefined) {
    const said = await explored(chain, hash, given.blockCreated);
    const host = hostOf(chain.explorers?.[0]?.url ?? "");
    if (said.ok)
      return said.value
        ? { text: `${label}verified by the explorer, ${host}`, failed: false }
        : { text: `${label}WRONG: not in that block, says ${host}`, failed: true };
    unanswered.push(`${host}: ${said.why}`);
  }
  return { text: `${label}NOT VERIFIED (${unanswered.join("; ")})`, failed: true };
};

/** The functions the check reads, by selector: `cast sig "systemConfig()"`. */
const SYSTEM_CONFIG = "0x33d7e2bd";
const OPTIMISM_PORTAL = "0x0a49cb03";
const L1_STANDARD_BRIDGE = "0x078f29cf";
const L2_CHAIN_ID = "0xd6ae3cd5";
const OTHER_BRIDGE = "0xc89701a2";

/** Where the bridge of every chain of the OP Stack is, on that chain. */
const L2_BRIDGE = "0x4200000000000000000000000000000000000010";

/** The word a function of a contract gives, in lowercase hex without what fills it. */
const wordOf = async (url: string, to: string, data: string): Promise<Answer<string>> => {
  const answer = await ask(url, "eth_call", [{ to, data }, "latest"]);
  if (!answer.ok) return answer;
  if (typeof answer.value !== "string" || answer.value.length !== 66)
    return { ok: false, why: "not a word" };
  return { ok: true, value: answer.value.slice(2) };
};

const addressIn = (word: string): string => `0x${word.slice(24)}`.toLowerCase();

/** The bridge of a chain of the OP Stack, on the chain it settles on. */
const bridge = async (
  chain: Chain,
  given: OpStackContracts,
  nodes: ReadonlyArray<string>,
): Promise<Line> => {
  const label = "portal and bridge".padEnd(22);
  const settling = Object.values(chains).find(({ id }) => id === chain.sourceId);
  if (settling === undefined) return { text: `${label}WRONG: settles on no chain`, failed: true };
  const unanswered: Array<string> = [];
  for (const url of nodesOf(settling)) {
    const config = await wordOf(url, given.portal, SYSTEM_CONFIG);
    if (!config.ok) {
      unanswered.push(`${hostOf(url)}: ${config.why}`);
      continue;
    }
    const at = addressIn(config.value);
    const [portal, l1Bridge, id] = await Promise.all([
      wordOf(url, at, OPTIMISM_PORTAL),
      wordOf(url, at, L1_STANDARD_BRIDGE),
      wordOf(url, at, L2_CHAIN_ID),
    ]);
    if (!portal.ok || !l1Bridge.ok) {
      unanswered.push(`${hostOf(url)}: the SystemConfig did not answer`);
      continue;
    }
    if (id.ok) {
      if (Number(`0x${id.value}`) !== chain.id)
        return { text: `${label}WRONG: of chain ${Number(`0x${id.value}`)}`, failed: true };
    } else {
      const other = await wordOf(nodes[0]!, L2_BRIDGE, OTHER_BRIDGE);
      if (!other.ok) {
        unanswered.push(`${hostOf(nodes[0]!)}: the bridge there did not answer`);
        continue;
      }
      if (addressIn(other.value) !== given.l1StandardBridge.toLowerCase())
        return { text: `${label}WRONG: its bridge names ${addressIn(other.value)}`, failed: true };
    }
    if (addressIn(portal.value) !== given.portal.toLowerCase())
      return { text: `${label}WRONG: the portal is ${addressIn(portal.value)}`, failed: true };
    if (addressIn(l1Bridge.value) !== given.l1StandardBridge.toLowerCase())
      return { text: `${label}WRONG: the bridge is ${addressIn(l1Bridge.value)}`, failed: true };
    return { text: `${label}verified on ${settling.name}, at ${hostOf(url)}`, failed: false };
  }
  return { text: `${label}NOT VERIFIED (${unanswered.join("; ")})`, failed: true };
};

const DAY = 86_400;

/** The number of a block and its time, in seconds. */
const headerAt = async (url: string, block: string): Promise<Answer<readonly [number, number]>> => {
  const answer = await ask(url, "eth_getBlockByNumber", [block, false]);
  if (!answer.ok) return answer;
  const header = answer.value as { readonly number?: string; readonly timestamp?: string } | null;
  return typeof header?.number === "string" && typeof header.timestamp === "string"
    ? { ok: true, value: [Number(header.number), Number(header.timestamp)] }
    : { ok: false, why: `no block ${block}` };
};

/**
 * The seconds between two blocks, over the last day. How many blocks a day has is read from the
 * last thousand, and not from what the chain says: that is what is checked.
 */
const pace = async (url: string): Promise<Answer<number>> => {
  const last = await headerAt(url, "latest");
  if (!last.ok) return last;
  const [number, time] = last.value;
  const since = async (blocks: number): Promise<Answer<number>> => {
    const first = await headerAt(url, hex(BigInt(number - blocks)));
    return first.ok ? { ok: true, value: (time - first.value[1]) / blocks } : first;
  };
  const recent = await since(1000);
  return recent.ok ? since(Math.min(number, Math.round(DAY / recent.value))) : recent;
};

const blocks = async (chain: Chain, nodes: ReadonlyArray<string>): Promise<Line> => {
  const label = "blocks".padEnd(22);
  const unanswered: Array<string> = [];
  for (const url of nodes) {
    const measured = await pace(url);
    if (!measured.ok) {
      unanswered.push(`${hostOf(url)}: ${measured.why}`);
      continue;
    }
    const every = `one every ${measured.value.toFixed(3)} s`;
    if (chain.blockTime === undefined)
      return { text: `${label}${every}, and the chain says nothing`, failed: true };
    const said = Duration.toMillis(chain.blockTime) / 1000;
    const margin = said * (MOVING.has(chain.id) ? 0.5 : 0.15);
    return Math.abs(measured.value - said) <= margin
      ? { text: `${label}${every}, the chain says ${said} s`, failed: false }
      : { text: `${label}WRONG: ${every}, the chain says ${said} s`, failed: true };
  }
  return { text: `${label}NOT MEASURED (${unanswered.join("; ")})`, failed: true };
};

/** How long a WebSocket is watched, in seconds: some nodes close it after 30. */
const WATCHED = 45;

/**
 * The id of the chain a WebSocket is on, when it does what `Block.watch` needs of it: it gives
 * the latest block, then the new ones, and stays open.
 */
const chainIdOver = (url: string): Promise<Answer<unknown>> =>
  new Promise((resolve) => {
    // A page always sends its origin, and some nodes refuse one they do not know. Node takes
    // headers there, which the type of a browser does not say.
    const options = { headers: { origin: "https://example.com" } } as unknown as string[];
    const socket = new WebSocket(url, options);
    const asked = ["eth_chainId", "eth_blockNumber", "eth_subscribe"];
    const results: Array<unknown> = [];
    let heads = 0;
    let opened = false;
    const done = (answer: Answer<unknown>) => {
      clearTimeout(late);
      resolve(answer);
      socket.close();
    };
    const late = setTimeout(() => {
      const missing = asked.find((_, id) => results[id] === undefined);
      if (missing !== undefined) done({ ok: false, why: `no answer to ${missing}` });
      else if (heads === 0) done({ ok: false, why: `no new block in ${WATCHED} s` });
      else done({ ok: true, value: results[0] });
    }, WATCHED * 1000);
    socket.onopen = () => {
      opened = true;
      for (const [id, method] of asked.entries()) {
        const params = method === "eth_subscribe" ? ["newHeads"] : [];
        socket.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
      }
    };
    socket.onmessage = ({ data }) => {
      const { id, result, error } = JSON.parse(String(data)) as {
        readonly id?: number;
        readonly result?: unknown;
        readonly error?: { readonly message: string };
      };
      // a message without an id is a new block
      if (typeof id !== "number") heads++;
      else if (error === undefined) results[id] = result;
      else done({ ok: false, why: `${asked[id]}: ${error.message}` });
    };
    const closed = () =>
      done({ ok: false, why: opened ? `closes before ${WATCHED} s` : "does not open" });
    socket.onerror = closed;
    socket.onclose = closed;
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
    given === undefined ? [] : [twice(() => deployment(chain, name, given, nodes))],
  );
  const { opStack } = chain;
  if (opStack !== undefined) contracts.push(twice(() => bridge(chain, opStack, nodes)));
  return [...lines, ...(await Promise.all([...contracts, twice(() => blocks(chain, nodes))]))];
};

let failures = 0;
// a local node has nothing that was deployed in a block known beforehand
const known: Readonly<Record<string, Chain>> = chains;
const asked = process.argv.slice(2);
const unknown = asked.filter((name) => known[name] === undefined);
if (unknown.length > 0) throw new Error(`No chain is named ${unknown.join(", ")}`);
const all = (asked.length > 0 ? asked.map((name) => known[name]!) : Object.values(chains)).filter(
  (chain) => chain.id !== chains.anvil.id,
);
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
