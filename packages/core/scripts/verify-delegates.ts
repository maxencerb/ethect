/**
 * Runs a batch through the contracts `Delegation` names, `simple7702`, `metaMask` and `calibur`,
 * where they are deployed: on every chain of `@ethect/core/chains` that has a public URL.
 *
 *   vp run @ethect/core#verify:delegates
 *   node packages/core/scripts/verify-delegates.ts
 *
 * Nothing is signed and nothing is sent. For the time of an `eth_call`, an account that nobody
 * has the key of is given the code of one that delegates, and some ether (a state override). It
 * then calls itself as `Delegation.batching` makes an account do:
 *
 * - a delegate whose batch is that of ERC-7821 says that it runs one, asked as `batching` asks;
 * - two calls that succeed, the first with ether: the batch succeeds;
 * - the same with a second call that reverts: the batch reverts, and what is read out of it is
 *   what that call gave, with its index when the delegate says it.
 *
 * A delegate that a chain does not have is no failure: `Delegation.batching` looks for its code
 * before an account delegates to it. It has to be on Ethereum, and to run where it is. Nor is a
 * chain without EIP-7702, which has contracts and no account that delegates to them: its node runs
 * the code of such an account as it is written, and finds no opcode in it. Nor is a node that takes no
 * state override: it says nothing of the delegate, and on every chain but Ethereum the line says so.
 *
 * When a node does not answer, as one that was asked too much, the next node of the chain is asked.
 */
import { Effect } from "effect";
import { decodeErrorResult, encodeFunctionData, multicall3Abi, parseAbi } from "viem";
import type { Chain } from "../src/chain/Chain.ts";
import * as chains from "../src/chains.ts";
import { opened, SUPPORTS, YES } from "../src/delegation/batch.ts";
import * as Delegation from "../src/delegation/Delegation.ts";
import type { Address } from "../src/primitives/Address.ts";
import type { Hex } from "../src/primitives/Hex.ts";
import {
  type Answer,
  ask,
  firstOf,
  hex,
  hostOf,
  type Line,
  nodesOf,
  report,
  twice,
} from "./nodes.ts";

/** Each delegate, and which call of a batch reverted, as it says it. */
const delegates = [
  { name: "simple7702", delegate: Delegation.simple7702, call: 1 },
  { name: "metaMask", delegate: Delegation.metaMask, call: undefined },
  { name: "calibur", delegate: Delegation.calibur, call: undefined },
];

const account = `0x${"7702".repeat(10)}` as Address;

const aggregate3 = (calls: ReadonlyArray<Address>): Hex =>
  encodeFunctionData({
    abi: multicall3Abi,
    functionName: "aggregate3",
    args: [calls.map((target) => ({ target, allowFailure: false, callData: "0x" as const }))],
  });

/** Two calls to Multicall3: one that takes a wei and does nothing, and one that may revert. */
const batchOf = ({ encode }: Delegation.Known, to: Address, reverts: boolean): Hex =>
  Effect.runSync(
    encode([
      { to, value: 1n, data: aggregate3([]) },
      { to, value: 0n, data: aggregate3(reverts ? [to] : []) },
    ]),
  );

const reasonOf = (data: Hex): string => {
  try {
    return String(decodeErrorResult({ abi: parseAbi(["error Error(string)"]), data }).args[0]);
  } catch {
    return data;
  }
};

/** What a node of the kind of Geth says where no account delegates. */
const NONE_DELEGATES = "opcode 0xef not defined";

/** The code of a contract that gives 7, whatever it is asked. */
const GIVES_SEVEN = "0x600760005260206000f3";

/**
 * Why a node cannot run code that is given with a call, or `undefined` when it can. Some refuse a
 * state override, and others ignore it: a call to an account with no code then succeeds.
 */
const noOverride = async (url: string): Promise<Answer<string | undefined>> => {
  const state = { [account]: { code: GIVES_SEVEN } };
  const answer = await ask(url, "eth_call", [{ to: account, data: "0x" }, "latest", state]);
  if (!answer.ok) return answer.refused ? { ok: true, value: answer.why } : answer;
  return { ok: true, value: Number(answer.value) === 7 ? undefined : "it is ignored" };
};

/** What is wrong with a delegate that is on the chain of a node, or `undefined`. */
const problem = async (
  { delegate, call }: (typeof delegates)[number],
  multicall3: Address,
  url: string,
): Promise<Answer<string | undefined>> => {
  const state = {
    // Monad takes nothing from an account that delegates once it has less than 10 MON
    [account]: { code: Delegation.toCode(delegate.address), balance: hex(100n * 10n ** 18n) },
  };
  const run = (data: Hex) =>
    ask(url, "eth_call", [{ from: account, to: account, data }, "latest", state]);
  const wrong = (what: string) => ({ ok: true, value: what }) as const;

  const works = batchOf(delegate, multicall3, false);
  if (works.startsWith(SUPPORTS.function)) {
    const says = await ask(url, "eth_call", [
      { to: delegate.address, data: SUPPORTS.data },
      "latest",
    ]);
    if (!says.ok)
      return says.refused ? wrong(`it does not say whether it runs a batch: ${says.why}`) : says;
    if (says.value !== YES) return wrong(`it says that it runs no batch: ${String(says.value)}`);
  }
  const good = await run(works);
  if (!good.ok) return good.refused ? wrong(`a batch fails: ${good.why}`) : good;
  const input = batchOf(delegate, multicall3, true);
  const bad = await run(input);
  if (bad.ok) return wrong("a batch succeeds with a call that reverts");
  if (!bad.refused) return bad;
  if (typeof bad.data !== "string") return wrong(`a batch that reverts gives no data: ${bad.why}`);
  const found = opened(input, bad.data as Hex);
  const reason = reasonOf(found.data);
  if (reason !== "Multicall3: call failed") return wrong(`a batch reverts with ${reason}`);
  return found.call === call
    ? { ok: true, value: undefined }
    : wrong(`it says that the call ${found.call} reverted`);
};

/** What one node says of a delegate. */
const check = async (
  chain: Chain,
  known: (typeof delegates)[number],
  multicall3: Address,
  url: string,
): Promise<Answer<Line>> => {
  const line = (text: string, failed: boolean): Answer<Line> => ({
    ok: true,
    value: { text: `${known.name.padEnd(12)}${text}`, failed },
  });
  // it has to be on Ethereum, and to run there
  const isMainnet = chain.id === chains.mainnet.id;
  const code = await ask(url, "eth_getCode", [known.delegate.address, "latest"]);
  if (!code.ok) return code;
  if (code.value === "0x") return line("is not on this chain", isMainnet);
  const why = await noOverride(url);
  if (!why.ok) return why;
  if (why.value !== undefined) {
    const cannot = "is there, and its node cannot run it: it takes no state override";
    return line(`${cannot} (${hostOf(url)}: ${why.value})`, isMainnet);
  }
  const wrong = await problem(known, multicall3, url);
  if (!wrong.ok) return wrong;
  if (wrong.value === undefined) return line(`runs a batch at ${hostOf(url)}`, false);
  return wrong.value.includes(NONE_DELEGATES)
    ? line("is there, on a chain where no account delegates", false)
    : line(`WRONG at ${hostOf(url)}: ${wrong.value}`, true);
};

const verify = async (chain: Chain): Promise<ReadonlyArray<Line>> => {
  const nodes = nodesOf(chain);
  const multicall3 = chain.contracts?.multicall3?.address;
  if (nodes.length === 0 || multicall3 === undefined)
    return [{ text: "no public URL, or no Multicall3: nothing to ask", failed: false }];
  return Promise.all(
    delegates.map((known) =>
      twice(async () => {
        const line = await firstOf(nodes, async (url) => {
          const id = await ask(url, "eth_chainId", []);
          if (!id.ok) return id;
          return Number(id.value) === chain.id
            ? check(chain, known, multicall3, url)
            : { ok: false, why: `on chain ${Number(id.value)}` };
        });
        return line.ok
          ? line.value
          : { text: `${known.name.padEnd(12)}NOT VERIFIED (${line.why})`, failed: true };
      }),
    ),
  );
};

// a local node has nothing that was deployed beforehand
const known = Object.values(chains).filter(({ id }) => id !== chains.anvil.id);
await report(known, verify, "Every delegate runs a batch where a node can show it.");
