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
 * the code of such an account as it is written, and finds no opcode in it.
 */
import { Effect } from "effect";
import { decodeErrorResult, encodeFunctionData, multicall3Abi, parseAbi } from "viem";
import type { Chain } from "../src/chain/Chain.ts";
import * as chains from "../src/chains.ts";
import { opened, SUPPORTS, YES } from "../src/delegation/batch.ts";
import * as Delegation from "../src/delegation/Delegation.ts";
import type { Address } from "../src/primitives/Address.ts";
import type { Hex } from "../src/primitives/Hex.ts";
import { type Answer, ask, hex, hostOf, nodeOf, nodesOf } from "./nodes.ts";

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

/** What is wrong with a delegate that is on the chain of a node, or `undefined`. */
const problem = async (
  { delegate, call }: (typeof delegates)[number],
  multicall3: Address,
  url: string,
): Promise<string | undefined> => {
  const state = {
    // Monad takes nothing from an account that delegates once it has less than 10 MON
    [account]: { code: Delegation.toCode(delegate.address), balance: hex(100n * 10n ** 18n) },
  };
  const run = (data: Hex) =>
    ask(url, "eth_call", [{ from: account, to: account, data }, "latest", state]);

  const works = batchOf(delegate, multicall3, false);
  if (works.startsWith(SUPPORTS.function)) {
    const says = await ask(url, "eth_call", [
      { to: delegate.address, data: SUPPORTS.data },
      "latest",
    ]);
    if (!says.ok) return `it does not say whether it runs a batch: ${says.why}`;
    if (says.value !== YES) return `it says that it runs no batch: ${String(says.value)}`;
  }
  const good = await run(works);
  if (!good.ok) return `a batch fails: ${good.why}`;
  const input = batchOf(delegate, multicall3, true);
  const bad = await run(input);
  if (bad.ok) return "a batch succeeds with a call that reverts";
  if (typeof bad.data !== "string") return `a batch that reverts gives no data: ${bad.why}`;
  const found = opened(input, bad.data as Hex);
  const reason = reasonOf(found.data);
  if (reason !== "Multicall3: call failed") return `a batch reverts with ${reason}`;
  return found.call === call ? undefined : `it says that the call ${found.call} reverted`;
};

/** One line of the report: `failed` says that the check does not pass. */
interface Line {
  readonly text: string;
  readonly failed: boolean;
}

const verify = async (chain: Chain): Promise<ReadonlyArray<Line>> => {
  const nodes = nodesOf(chain);
  const multicall3 = chain.contracts?.multicall3?.address;
  if (nodes.length === 0 || multicall3 === undefined)
    return [{ text: "no public URL, or no Multicall3: nothing to ask", failed: false }];
  const node: Answer<string> = await nodeOf(chain, nodes);
  if (!node.ok) return [{ text: `NO NODE (${node.why})`, failed: true }];
  const url = node.value;
  return Promise.all(
    delegates.map(async (known): Promise<Line> => {
      const label = known.name.padEnd(12);
      const code = await ask(url, "eth_getCode", [known.delegate.address, "latest"]);
      if (!code.ok) return { text: `${label}NOT VERIFIED (${code.why})`, failed: true };
      if (code.value === "0x")
        return { text: `${label}is not on this chain`, failed: chain.id === chains.mainnet.id };
      const wrong = await problem(known, multicall3, url);
      if (wrong === undefined) {
        return { text: `${label}runs a batch at ${hostOf(url)}`, failed: false };
      }
      return wrong.includes(NONE_DELEGATES)
        ? { text: `${label}is there, on a chain where no account delegates`, failed: false }
        : { text: `${label}WRONG at ${hostOf(url)}: ${wrong}`, failed: true };
    }),
  );
};

// a local node has nothing that was deployed beforehand
const known = Object.values(chains).filter(({ id }) => id !== chains.anvil.id);
const reports = await Promise.all(known.map(verify));

for (const [index, { name, id }] of known.entries()) {
  console.log(`${name} (${id})`);
  for (const { text } of reports[index]!) console.log(`  ${text}`);
}

const failures = reports.flat().filter(({ failed }) => failed).length;
if (failures > 0) {
  console.log(`\n${failures} of the facts above could not be confirmed.`);
  process.exitCode = 1;
} else console.log("\nEvery delegate runs a batch on the chains that have it.");
