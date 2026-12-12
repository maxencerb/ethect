/**
 * Per-call cost end to end, over a node that answers from memory with no
 * latency (`src/speed/rpc/node.ts`): what a program pays per call beside the
 * network. Run with `vpx src/speed/rpc-call.bench.ts [group…]`.
 *
 * ethect: the layer is built once in a `ManagedRuntime`, then `runPromise` per
 * call. viem: `createPublicClient` once, then the action per call. Over a
 * provider, ethect is `Transport.eip1193(provider)` and viem `custom(provider)`;
 * over HTTP both get the same in-memory `fetch` (JSON text in and out).
 *
 * Before each group, one run of each contender is counted: what it sends is
 * printed (`sends`), so that a line that sends less is seen.
 */
import { Effect, Layer, type ManagedRuntime } from "effect";
import { Address, Call, Erc20, Ev, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { erc20Abi, parseAbiItem } from "viem";
import { compare, type CompareOptions, type Contenders } from "../harness.ts";
import { ethectLayers, runtimeOf, signerLayer, viemClient, viemWallet } from "./rpc/clients.ts";
import { digest } from "./rpc/digest.ts";
import * as Node from "./rpc/node.ts";

const FILE = "rpc-call";
const only = process.argv.slice(2);
const wanted = (group: string) => only.length === 0 || only.some((word) => group.includes(word));

const ACCOUNT = Address.makeUnsafe("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const USDT = Address.makeUnsafe("0xdAC17F958D2ee523a2206206994597C13D831ec7");
const WETH = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
const RECIPIENT = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
/** 1,000 distinct accounts, for the concurrent group. */
const ACCOUNTS = Array.from({ length: 1000 }, (_, index) =>
  Address.makeUnsafe(`0x${(index + 1).toString(16).padStart(40, "0")}`),
);
/** 100 distinct owners, for the batched reads. */
const OWNERS = ACCOUNTS.slice(0, 100);

type Runtime = ManagedRuntime.ManagedRuntime<any, any>;
const rt: Record<string, Runtime> = {
  raw: await runtimeOf(ethectLayers.raw),
  promise: await runtimeOf(ethectLayers.promise),
  eip1193: await runtimeOf(ethectLayers.eip1193),
  http: await runtimeOf(ethectLayers.http),
  httpBatch: await runtimeOf(ethectLayers.httpBatch),
  eip1193Direct: await runtimeOf(Layer.merge(ethectLayers.eip1193, Call.batching(false))),
  eip1193Window0: await runtimeOf(Layer.merge(ethectLayers.eip1193, Call.batching({ window: 0 }))),
  eip1193Window5: await runtimeOf(
    Layer.merge(ethectLayers.eip1193, Call.batching({ window: "5 millis" })),
  ),
  eip1193Signer: await runtimeOf(Layer.merge(ethectLayers.eip1193, signerLayer)),
};
const viem = {
  custom: viemClient("custom"),
  http: viemClient("http"),
  httpBatch: viemClient("httpBatch"),
  customMulticall: viemClient("custom", true),
  // one aggregate3 for any number of calls, as ethect sends them (viem cuts at 1,024 bytes by default)
  customMulticallOne: viemClient("custom", { batchSize: 1_000_000 }),
  wallet: viemWallet("custom"),
};

/** Runs a group, after printing what one run of each contender sends. */
const run = async (group: string, contenders: () => Contenders, options: CompareOptions = {}) => {
  if (!wanted(group)) return;
  const made = contenders();
  console.log(`\n${group}\n  sends, per run:`);
  for (const [name, once] of Object.entries(made)) {
    Node.reset();
    Node.takePosts();
    await once();
    const sent = Node.counted();
    const posts = Node.takePosts();
    console.log(
      `    ${name.padEnd(28)} ${JSON.stringify(sent)}${posts > 0 ? ` in ${posts} HTTP request(s)` : ""}`,
    );
  }
  await compare(FILE, group, made, options);
};

const text = (value: unknown) => String(value);

// --- one value --------------------------------------------------------------------------------

await run(
  "call: getBalance over a provider (eth_getBalance)",
  () => ({
    "ethect (eip1193)": () => rt.eip1193!.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (own promise layer)": () => rt.promise!.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (raw sync service)": () => rt.raw!.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (Call.balance)": () => rt.eip1193Direct!.runPromise(Call.read(Call.balance(ACCOUNT))),
    viem: () => viem.custom.getBalance({ address: ACCOUNT }),
  }),
  { same: text },
);

await run(
  "call: getBalance over HTTP (in-memory fetch)",
  () => ({
    "ethect (http)": () => rt.http!.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "viem (http)": () => viem.http.getBalance({ address: ACCOUNT }),
  }),
  { same: text },
);

await run(
  "call: getBlock, 295 full txs, over a provider",
  () => ({
    "ethect (eip1193)": () => rt.eip1193!.runPromise(Eth.getBlockByNumber("latest", true)),
    viem: () => viem.custom.getBlock({ blockTag: "latest", includeTransactions: true }),
  }),
  { same: digest.block },
);

await run(
  "call: getBlock, 295 full txs, over HTTP (in-memory fetch)",
  () => ({
    "ethect (http)": () => rt.http!.runPromise(Eth.getBlockByNumber("latest", true)),
    "viem (http)": () => viem.http.getBlock({ blockTag: "latest", includeTransactions: true }),
  }),
  { same: digest.block },
);

await run(
  "call: ERC-20 balanceOf, one eth_call, no batching",
  () => ({
    "ethect (Call.batching(false))": () =>
      rt.eip1193Direct!.runPromise(Call.read({ to: USDC, data: Erc20.balanceOf(ACCOUNT) })),
    viem: () =>
      viem.custom.readContract({
        address: USDC,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [ACCOUNT],
      }),
  }),
  { same: text },
);

// The default reader waits one turn of the scheduler for more reads (window 0). With a window of
// 5 ms, the old default, a read alone waits those 5 ms too.
await run(
  "latency: one balanceOf read with each reader",
  () => ({
    "ethect (default reader, window 0)": () =>
      rt.eip1193!.runPromise(Call.read({ to: USDC, data: Erc20.balanceOf(ACCOUNT) })),
    "ethect (window: 5 ms)": () =>
      rt.eip1193Window5!.runPromise(Call.read({ to: USDC, data: Erc20.balanceOf(ACCOUNT) })),
    "ethect (batching(false))": () =>
      rt.eip1193Direct!.runPromise(Call.read({ to: USDC, data: Erc20.balanceOf(ACCOUNT) })),
    viem: () =>
      viem.custom.readContract({
        address: USDC,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [ACCOUNT],
      }),
  }),
  { same: text, time: 300 },
);

// --- many reads -------------------------------------------------------------------------------

const views = OWNERS.map((owner) => ({ to: USDC, data: Erc20.balanceOf(owner) }));
const reads = views.map((view) => Call.read(view));
const contracts = OWNERS.map(
  (owner) => ({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [owner] }) as const,
);
const values = (list: ReadonlyArray<unknown>) =>
  list.map((each: any) => String(each?.result ?? each)).join(",");

await run(
  "batch: 100 balanceOf in one aggregate3 eth_call, asked as one list",
  () => ({
    "ethect (Call.all)": () => rt.eip1193!.runPromise(Call.all(views)),
    "viem (multicall, one chunk)": () =>
      viem.custom.multicall({ contracts, allowFailure: false, batchSize: 0 }),
    "viem (multicall, default)": () => viem.custom.multicall({ contracts, allowFailure: false }),
  }),
  { same: values as (result: unknown) => unknown },
);

await run(
  "batch: 100 balanceOf issued separately, merged by the client",
  () => ({
    "ethect (window: 0)": () =>
      rt.eip1193Window0!.runPromise(Effect.all(reads, { concurrency: "unbounded" })),
    "viem (batch.multicall, one chunk)": () =>
      Promise.all(contracts.map((contract) => viem.customMulticallOne.readContract(contract))),
    "viem (batch.multicall, default)": () =>
      Promise.all(contracts.map((contract) => viem.customMulticall.readContract(contract))),
  }),
  { same: values as (result: unknown) => unknown },
);

// --- logs -------------------------------------------------------------------------------------

const range = { fromBlock: 0x1960118n, toBlock: 0x1960181n };
const transfer = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);
const transfers = (list: ReadonlyArray<any>) =>
  list
    .map((each) => {
      const args = each.args ?? each;
      return `${String(args.from).toLowerCase()}>${String(args.to).toLowerCase()}:${args.value}`;
    })
    .join("\n");

await run(
  "logs: eth_getLogs of 1,000 Transfer logs, decoded",
  () => ({
    "ethect (Ev.logs)": () =>
      rt.eip1193!.runPromise(Ev.logs(Erc20.Transfer, { address: [USDT, USDC, WETH], ...range })),
    "viem (getLogs, event)": () =>
      viem.custom.getLogs({ address: [USDT, USDC, WETH], event: transfer, ...range }),
  }),
  { same: transfers as (result: unknown) => unknown },
);

// --- transactions -----------------------------------------------------------------------------

await run(
  "send: prepare, sign with a local key, eth_sendRawTransaction",
  () => ({
    "ethect (Tx.submit)": () =>
      rt.eip1193Signer!.runPromise(Tx.submit({ to: RECIPIENT, value: 1n })),
    "viem (sendTransaction)": () => viem.wallet.sendTransaction({ to: RECIPIENT, value: 1n }),
  }),
  {
    same: (result: any) => {
      const hash = typeof result === "string" ? result : result.hashes[0];
      return typeof hash === "string" && hash.length === 66;
    },
  },
);

const mined = Node.fixtures.receipt.transactionHash as `0x${string}`;
await run(
  "wait: the receipt of a transaction already mined",
  () => ({
    "ethect (Tx.wait)": () => rt.eip1193!.runPromise(Tx.wait(mined)),
    "viem (waitForTransactionReceipt)": () =>
      viem.custom.waitForTransactionReceipt({ hash: mined }),
  }),
  { same: digest.receipt, time: 300 },
);

// --- concurrency ------------------------------------------------------------------------------

await run(
  "concurrent: 1,000 getBalance at once over a provider",
  () => ({
    "ethect (eip1193)": () =>
      rt.eip1193!.runPromise(
        Effect.all(
          ACCOUNTS.map((account) => Eth.getBalance(account, "latest")),
          { concurrency: "unbounded" },
        ),
      ),
    viem: () => Promise.all(ACCOUNTS.map((address) => viem.custom.getBalance({ address }))),
  }),
  { same: (list: any) => list.map(String).join(",") },
);

await run(
  "concurrent: 1,000 getBalance at once over HTTP, JSON-RPC batch",
  () => ({
    "ethect (http, batch)": () =>
      rt.httpBatch!.runPromise(
        Effect.all(
          ACCOUNTS.map((account) => Eth.getBalance(account, "latest")),
          { concurrency: "unbounded" },
        ),
      ),
    "viem (http, batch)": () =>
      Promise.all(ACCOUNTS.map((address) => viem.httpBatch.getBalance({ address }))),
  }),
  { same: (list: any) => list.map(String).join(",") },
);

await Promise.all(Object.values(rt).map((runtime) => runtime.dispose()));
