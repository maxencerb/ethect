---
title: ethect
description: Ethereum on Effect for TypeScript. Build typed contract calls, batch reads, send transactions and handle failures by tag. Every JSON-RPC method is a typed function.
hero: Ethereum, on Effect.
tagline: A TypeScript alternative to viem. Read and write contracts, watch events and connect wallets. The type tells you what comes back, what can fail and which services to provide.
---

::::Section{id="effect-type" eyebrow="The Effect type" title="What does a transfer need?" highlight="need?"}

A contract call is plain data. Here `USDC` and `to` are addresses, and `amount` is a `bigint` in
raw token units. [`Tx.send`](/reference/tx/send) describes the transfer. Nothing leaves your
program until you run the `Effect`.

::Anatomy

::::

::::Section{id="examples" eyebrow="Interactive examples" title="Ethereum in action." highlight="in action."}

::Runs

::::

::::Section{id="coming-from-viem" eyebrow="Coming from viem" title="Where does the node go?" highlight="node"}

In viem, a client holds the transport. With ethect, you can describe the same balance check
before you choose a node. Supply the transport when you run the check.

:::Compare

```ts title="viem.ts" collapse={1-6}
import { createPublicClient, erc20Abi, http } from "viem";
import { mainnet } from "viem/chains";

declare const url: string;
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const OWNER = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

const client = createPublicClient({
  chain: mainnet,
  transport: http(url),
  batch: { multicall: true },
});

const usdc = { address: USDC, abi: erc20Abi } as const;

try {
  const [symbol, balance] = await Promise.all([
    client.readContract({ ...usdc, functionName: "symbol" }),
    client.readContract({ ...usdc, functionName: "balanceOf", args: [OWNER] }),
  ]);
} catch (error) {
  // error: unknown
}
```

- The client chooses the node and enables batching.
- The caught error has type `unknown`.

```ts title="ethect.ts" collapse={1-5}
import { Effect } from "effect";
import { Address, Call, Erc20 } from "@ethect/core";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const OWNER = Address.makeUnsafe("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");

export const holding = Call.all({
  symbol: { to: USDC, data: Erc20.symbol() },
  balance: { to: USDC, data: Erc20.balanceOf(OWNER) },
}).pipe(
  // the node is down: a value, not an exception
  Effect.catchReason("TransportError", "Unreachable", () =>
    Effect.succeed({ symbol: "?", balance: 0n }),
  ),
);
```

- `Call.all` groups compatible reads. Provide the node as a `Layer` at runtime.
- Only an unreachable node gives the fallback. Other failures stay in the type.

:::

::Action{href="/getting-started/coming-from-viem" text="Explore the migration guide"}

::::

::::Section{id="package" eyebrow="Package reference" title="Five ways into ethect." highlight="ethect."}

::Entries

::::

::::Section{id="status" eyebrow="Project status" title="Tested against real nodes." highlight="real nodes."}

::Status

::::

::Closing

::Footer
