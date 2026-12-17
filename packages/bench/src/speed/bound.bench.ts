/**
 * What a call costs in each of its forms: building one, reading one, reading one at a block
 * said around it, and reading many in one `eth_call`. The reads go to an in-memory node.
 *
 *   cd packages/bench && vpx src/speed/bound.bench.ts [group…]
 */
import { Effect } from "effect";
import { Address, Call, Erc20 } from "@ethect/core";
import { erc20Abi } from "viem";
import { compare, type CompareOptions, type Contenders } from "../harness.ts";
import { ethectLayers, runtimeOf, viemClient } from "./rpc/clients.ts";

const FILE = "bound";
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
const OWNER = OWNERS[0]!;
const usdc = Erc20(USDC);

await run(
  "build: 1,000 balanceOf calls",
  () => ({
    "{ to, data: Erc20.balanceOf(owner) }": () =>
      OWNERS.map((owner) => ({ to: USDC, data: Erc20.balanceOf(owner) })).length,
    "Erc20(USDC).balanceOf(owner)": () =>
      OWNERS.map((owner) => Erc20(USDC).balanceOf(owner)).length,
    "usdc.balanceOf(owner), bound once": () => OWNERS.map((owner) => usdc.balanceOf(owner)).length,
    "Erc20.balanceOf(owner).at(USDC)": () =>
      OWNERS.map((owner) => Erc20.balanceOf(owner).at(USDC)).length,
    "Erc20.balanceOf(owner), data alone": () =>
      OWNERS.map((owner) => Erc20.balanceOf(owner)).length,
    "viem (an object literal)": () =>
      OWNERS.map((owner) => ({
        address: USDC,
        abi: erc20Abi,
        functionName: "balanceOf" as const,
        args: [owner] as const,
      })).length,
  }),
  { same: (count) => count, time: 1000 },
);

const runtime = await runtimeOf(ethectLayers.eip1193);
const viem = viemClient("custom");
const text = (value: unknown) => String(value);

await run(
  "read: one balanceOf (in-memory node)",
  () => ({
    "yield* Erc20(USDC).balanceOf(owner)": () => runtime.runPromise(Erc20(USDC).balanceOf(OWNER)),
    "usdc.balanceOf(owner), bound once": () => runtime.runPromise(usdc.balanceOf(OWNER)),
    "Erc20.balanceOf(owner).at(USDC)": () => runtime.runPromise(Erc20.balanceOf(OWNER).at(USDC)),
    "viem readContract": () =>
      viem.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [OWNER] }),
  }),
  { same: text, time: 1500 },
);

await run(
  "read: one balanceOf at a block (in-memory node)",
  () => ({
    "usdc.balanceOf(owner)": () => runtime.runPromise(usdc.balanceOf(OWNER)),
    "usdc.balanceOf(owner).pipe(Call.block(block))": () =>
      runtime.runPromise(usdc.balanceOf(OWNER).pipe(Call.block(21_000_000n))),
    "the same, with Call.from too": () =>
      runtime.runPromise(usdc.balanceOf(OWNER).pipe(Call.block(21_000_000n), Call.from(OWNER))),
    "viem readContract, blockNumber": () =>
      viem.readContract({
        address: USDC,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [OWNER],
        blockNumber: 21_000_000n,
      }),
  }),
  { time: 1500 },
);

await run(
  "read: 100 balanceOf in one eth_call (in-memory node)",
  () => ({
    "Call.all of { to, data }": () =>
      runtime.runPromise(
        Call.all(HUNDRED.map((owner) => ({ to: USDC, data: Erc20.balanceOf(owner) }))),
      ),
    "Call.all of usdc.balanceOf(owner)": () =>
      runtime.runPromise(Call.all(HUNDRED.map((owner) => usdc.balanceOf(owner)))),
    "Effect.all of usdc.balanceOf(owner), unbounded": () =>
      runtime.runPromise(
        Effect.all(
          HUNDRED.map((owner) => usdc.balanceOf(owner)),
          { concurrency: "unbounded" },
        ),
      ),
  }),
  { same: (list) => (list as ReadonlyArray<bigint>).join(","), time: 1500 },
);

await run(
  "read: one balanceOf, in a deeper context (in-memory node)",
  () => ({
    "usdc.balanceOf(owner)": () => runtime.runPromise(usdc.balanceOf(OWNER)),
    "under a piped Call.block": () =>
      runtime.runPromise(usdc.balanceOf(OWNER).pipe(Call.block(21_000_000n))),
    "under a span": () => runtime.runPromise(usdc.balanceOf(OWNER).pipe(Effect.withSpan("read"))),
    "under a span and a piped Call.block": () =>
      runtime.runPromise(
        usdc.balanceOf(OWNER).pipe(Call.block(21_000_000n), Effect.withSpan("read")),
      ),
  }),
  { time: 1500 },
);
