---
title: Several chains
description: An app on two chains. The chains are given as a list, each with its node, each part of the program says which chain it is on, and a send is for that chain whatever chain the wallet is on.
---

An app on mainnet and on Base: a balance on each, and a transfer on Base. Each part of the
program says which chain it is on.

```ts title="app.ts" {10-11,17-20,28-29,34-36}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, type Eip1193, Erc20, Signer, Transport, Tx } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";

// The wallet: `window.ethereum`, or the provider a wallet SDK returns.
declare const provider: Eip1193.Provider;

// A token has one address per chain.
const USDC_MAINNET = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const USDC_BASE = Address.makeUnsafe("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

// The chains the app is on, each with its node. The wallet signs.
const App = Layer.merge(
  Signer.wallet(provider),
  Transport.chains([
    mainnet.pipe(Transport.http("https://ethereum-rpc.publicnode.com")),
    base.pipe(Transport.http("https://mainnet.base.org")),
  ]).pipe(Layer.provide(FetchHttpClient.layer)),
);

const program = Effect.gen(function* () {
  const me = yield* Signer.address;
  // A balance on each chain: each read says which chain it is on.
  const [held, heldOnBase] = yield* Effect.all(
    [
      Call.read({ to: USDC_MAINNET, data: Erc20.balanceOf(me) }).pipe(Transport.on(mainnet)),
      Call.read({ to: USDC_BASE, data: Erc20.balanceOf(me) }).pipe(Transport.on(base)),
    ],
    { concurrency: "unbounded" },
  );
  // A send on one: a transaction for Base, whatever chain the wallet is on.
  const receipt = yield* Tx.send({ to: USDC_BASE, data: Erc20.transfer(TO, 1_000_000n) }).pipe(
    Transport.on(base),
  );
  return { mainnet: held, base: heldOnBase, receipt };
});

const result = await program.pipe(Effect.provide(App), Effect.runPromise);
```

- **`Effect.all` with `concurrency: "unbounded"`** is `Promise.all`. `.pipe(f)` applies `f` to
  the value on its left.
- **`App`** is what the program runs with: the nodes it reads, and the wallet that signs.
- **`mainnet` and `base`** come from [`@ethect/core/chains`](/reference/chains). A chain is
  plain data: its id, its name, where Multicall3 is, how often a block comes.
- **A call names an address, and no chain.** `Erc20.balanceOf(me)` is the same data on both
  chains: only the address differs. What puts a read on a chain is `Transport.on`.

With viem you make one client per chain and pass the right one around. Here the chain is
said once, around a part of the program.

## The chains, each with its node

`Transport.chains` takes the chains as a list. Each one is piped into the way to reach it,
and any transport fits: HTTP for one chain, a WebSocket for another,
[several nodes as one](/reference/transport/fallback) for a third.

```ts {9-17}
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Transport } from "@ethect/core";
import { base, mainnet, optimism } from "@ethect/core/chains";

const Chains = Transport.chains([
  // pushed over a WebSocket
  mainnet.pipe(Transport.webSocket("wss://ethereum-rpc.publicnode.com")),
  // your node first, and the public URL when it fails
  base.pipe(
    Transport.fallback([
      Transport.http("https://base.example"),
      Transport.http("https://mainnet.base.org"),
    ]),
  ),
  // a chain alone: HTTP, at its public URL
  optimism,
]).pipe(Layer.provide([Socket.layerWebSocketConstructorGlobal, FetchHttpClient.layer]));
```

- **A chain alone is asked at its public URL.** It is rate limited, and it is for trying
  something: an application gives its own.
- **A chain that is not in the registry** is written with [`Chain.make`](/reference/chain),
  and goes in the list like the others.
- **Each transport is built the first time its chain is used.** A chain nobody is on opens no
  connection.

An app on one chain provides one `Transport`, with
[`Transport.layer`](/reference/transport/layer). `Transport.chains` provides none: it
provides the chains, and a read that is on no chain has no node to go to.

```ts {11-12}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

const Chains = Transport.chains([mainnet, base]).pipe(
  Layer.provide(FetchHttpClient.layer),
);

// @ts-expect-error the read does not say its chain: it still needs a Transport
Effect.runPromise(Eth.blockNumber().pipe(Effect.provide(Chains)));
```

**A program that does not say its chain does not compile.**

## Say the chain

`Transport.on(base)` puts a part of the program on a chain. Everything inside reads from the
node of that chain, and sends for that chain.

- **Put it around a whole part, not around each call.** A function that reads five things on
  Base takes one `Transport.on(base)`, at the end.
- **By the chain, or by its id.** `Transport.on(8453)` is the same: the chain can come from a
  route, a form or the wallet, as a number.
- **Each chain has its own blocks and its own nonces.** A key that signs on two chains has a
  counter on each.
- **Inside it, the node is on that chain.** The node you gave for Base is asked its chain id
  once. One that is on another chain fails with `TransportUnknownChain`, before anything is
  read.
- **Inside it, the chain is known.** Reads are merged at the Multicall3 of that chain, and its
  blocks are asked for at its pace, without finding either out: see
  [what the chain sets](/reference/transport/layer#what-the-chain-sets).

**A contract carries no chain.** An address is read on whatever chain the program is given:
the node is checked against that chain, and nothing checks the contract against it. A
program that must be on one chain checks it itself, with an error of its own:

```ts title="only-on.ts" {7-10}
import { Data, Effect } from "effect";
import { Call } from "@ethect/core";

class WrongChain extends Data.TaggedError("WrongChain")<{ expected: number; actual: number }> {}

/** Fails unless the node this runs on is on `expected`. Put it first in the program. */
export const onlyOn = (expected: number) =>
  Effect.flatMap(Call.read(Call.chainId), (actual) =>
    actual === expected ? Effect.void : Effect.fail(new WrongChain({ expected, actual })),
  );
```

Reading `Call.chainId` asks nothing of a transport given for a chain, by `Transport.layer` or
under `Transport.on`: the node was checked when the transport was built. A transport provided
without a chain is asked once, and the answer is kept.

## The wallet is on a chain too

A send is for the chain of your program: Base above. The wallet may be on mainnet. Before
every signature the wallet is asked where it is, and `onWrongChain` says what happens when
the two differ.

| The wallet is | `"switch"`, the default | `"fail"` |
| --- | --- | --- |
| on the chain of the send | signs | signs |
| on another chain | is asked to switch, then signs | fails with `SignerError` `"ChainMismatch"`. It is not asked to switch |

```ts {6,11-14}
import { Effect } from "effect";
import { type Call, type Eip1193, Signer, Transport, Tx } from "@ethect/core";
import { base } from "@ethect/core/chains";

declare const provider: Eip1193.Provider;
const Strict = Signer.wallet(provider, { onWrongChain: "fail" });

/** Sends on Base, and never moves the wallet by itself. */
export const send = (call: Call.Call<unknown, unknown>) =>
  Tx.send(call).pipe(
    Effect.catchIf(
      (error) => error._tag === "SignerError" && error.reason === "ChainMismatch",
      () => Effect.succeed("Switch your wallet to Base" as const),
    ),
    Transport.on(base),
    Effect.provide(Strict),
  );
```

- **Reads never depend on the wallet.** They go to your nodes, whatever chain the wallet is on.
- **A switch is a prompt.** The user can refuse it: the send fails with `SignerRejected`. A wallet
  that does not know the chain fails with `SignerError` `"UnknownChain"`.
- **In an app with a wallet picker**, [`Signer.connected`](/reference/signer/connected) takes
  the same option.

## A chain you have no node for

A wallet can be on a chain your app does not support. `Transport.on` with a chain that is
not in the list of `Transport.chains` fails with `TransportUnknownChain`, before anything is
sent.

```ts {7-12}
import { Effect } from "effect";
import { Transport } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

/** The height of the chain a wallet is on, or a message where the app has no node. */
export const heightOf = (chainId: number) =>
  Eth.blockNumber().pipe(
    Transport.on(chainId),
    Effect.map((height) => `block ${height}`),
    // No transport was given for chain 10: Transport.chains has 1, 8453
    Effect.catchTag("TransportUnknownChain", (error) => Effect.succeed(error.message)),
  );
```

Show the chains you support, and offer to switch:
[`Connection.switchChain`](/reference/connection/switch-chain) asks the wallet.

## Under the hood

::Trace

Each chain has its node, and the wallet is asked only to sign.

::::Requests
:::Phase{when="`Transport.on(base)`"}
::Request{to="node" label="node of Base" method="eth_chainId" note="the first time anything is on that chain. 0x2105: kept. Another id: `TransportUnknownChain`"}
::Request{to="program" note="every other time: nothing is sent"}
:::
:::Phase{when="the two balances"}
::Request{to="node" label="node of mainnet" method="eth_call" note="one read on this chain, directly to its USDC contract"}
::Request{to="node" label="node of Base" method="eth_call" note="one read on Base, also direct"}
:::
:::Phase{when="`Tx.send(…).pipe(Transport.on(base))`, with a wallet on mainnet"}
::Request{to="wallet" method="eth_chainId" note="0x1: not the chain of the send"}
::Request{to="wallet" method="wallet_switchEthereumChain" note="a prompt. With `&quot;fail&quot;`: `ChainMismatch`, no prompt"}
::Request{to="wallet" method="eth_chainId" note="verify that the wallet switched to Base"}
::Request{to="wallet" method="eth_sendTransaction" note="the prompt to sign"}
::Request{to="node" label="node of Base" method="eth_getTransactionReceipt" repeat="then at each block of Base, until it is in one" note="asked first"}
:::
::::

The transports and their failures are on
[`Transport.chains`](/reference/transport/chains), and what a wallet answers to a switch on
[`Signer.wallet`](/reference/signer/wallet#a-wallet-on-another-chain).
