/**
 * Building calls, and reading many at once: 1,000 ERC-20 `balanceOf` calls built (and built
 * then encoded), and one `Call.all` of 100 over the in-memory node of `rpc/node.ts`.
 *
 *   cd packages/bench && vpx src/speed/calls.bench.ts [group…]
 *
 * A call is `{ to, data }`, and `data` is what calling a function gives: nothing is encoded
 * until the call is read or sent.
 */
import { Effect } from "effect";
import { Address, Call, Erc20, Fn } from "@ethect/core";
import { encodeFunctionData, erc20Abi } from "viem";
import { compare, type CompareOptions, type Contenders } from "../harness.ts";
import { ethectLayers, runtimeOf } from "./rpc/clients.ts";

const FILE = "calls";
const only = process.argv.slice(2);
const wanted = (group: string) => only.length === 0 || only.some((word) => group.includes(word));
const run = async (group: string, contenders: () => Contenders, options: CompareOptions = {}) => {
  if (wanted(group)) await compare(FILE, group, contenders(), options);
};

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const OWNERS = Array.from({ length: 1000 }, (_, index) =>
  Address.makeUnsafe(`0x${(index + 1).toString(16).padStart(40, "0")}`),
);
const HUNDRED = OWNERS.slice(0, 100);

await run(
  "build: 1,000 balanceOf calls",
  () => ({
    "ethect { to, data: Erc20.balanceOf(owner) }": () =>
      OWNERS.map((owner) => ({ to: USDC, data: Erc20.balanceOf(owner) })).length,
    "ethect Erc20.balanceOf(owner), data alone": () =>
      OWNERS.map((owner) => Erc20.balanceOf(owner)).length,
    "viem (an object literal)": () =>
      OWNERS.map((owner) => ({
        address: USDC,
        abi: erc20Abi,
        functionName: "balanceOf" as const,
        args: [owner] as const,
      })).length,
  }),
  { same: (count) => count },
);

await run(
  "build and encode: 1,000 balanceOf calls",
  () => ({
    "ethect Call.encode": () =>
      Effect.runSync(
        Effect.forEach(OWNERS, (owner) => Call.encode({ to: USDC, data: Erc20.balanceOf(owner) })),
      ).map(({ data }) => data),
    "ethect Fn.encode": () =>
      Effect.runSync(Effect.forEach(OWNERS, (owner) => Fn.encode(Erc20.balanceOf(owner)))),
    "viem encodeFunctionData": () =>
      OWNERS.map((owner) =>
        encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
      ),
  }),
  { same: (list) => (list as ReadonlyArray<string>).join(","), time: 1000 },
);

const runtime = await runtimeOf(ethectLayers.eip1193);
await run(
  "Call.all: 100 balanceOf, built and read in one aggregate3 eth_call (in-memory node)",
  () => ({
    "ethect Call.all": () =>
      runtime.runPromise(
        Call.all(HUNDRED.map((owner) => ({ to: USDC, data: Erc20.balanceOf(owner) }))),
      ),
  }),
  { time: 1000 },
);
