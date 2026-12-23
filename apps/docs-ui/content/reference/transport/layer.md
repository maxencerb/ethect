---
title: Transport.layer
description: The transport of an application on one chain. It takes a chain, with or without the way to reach it, checks the node against it, and lets the chain set the defaults of its transport.
---

The transport of an application on one chain. It takes a [chain](/reference/chain), with or
without the way to reach it, and gives the `Layer` a program is provided with.

## Usage

```ts {7-9}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Call, Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

// Base, at this URL
const Base = Transport.layer(base.pipe(Transport.http("https://base.example"))).pipe(
  Layer.provide(FetchHttpClient.layer),
);

const block = await Call.read(Call.blockNumber).pipe(
  Effect.provide(Base),
  Effect.runPromise,
);
```

[`Transport.http(url)`](/reference/transport/http) alone is no layer. It is the way to reach
a node, for a chain to come: `base.pipe(Transport.http(url))` is Base, reached at that URL.
Forgetting the chain does not compile.

```ts {6-7}
import { Effect } from "effect";
import { Call, Transport } from "@ethect/core";

const block = Call.read(Call.blockNumber).pipe(
  // nothing says which chain the node is on
  // @ts-expect-error
  Effect.provide(Transport.http("https://base.example")),
);
```

### A chain alone

A chain given without a transport is asked over HTTP, at its first public URL.

```ts {5-6}
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";

const Public = Transport.layer(mainnet).pipe(Layer.provide(FetchHttpClient.layer));
const Local = Transport.layer(anvil).pipe(Layer.provide(FetchHttpClient.layer));
```

A public URL is rate limited: it is for trying something. `anvil` is
`http://127.0.0.1:8545`.

### A transport that pushes

Over a socket, the layer also provides
[`Subscriptions`](/reference/transport#subscriptions).

```ts {6-8}
import { Layer } from "effect";
import { Socket } from "effect/socket";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

const Live = Transport.layer(base.pipe(Transport.webSocket("wss://base.example"))).pipe(
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);
// Layer<Transport | Subscriptions, Transport.UnknownChain>
```

### Several nodes for the chain

[`Transport.fallback`](/reference/transport/fallback) and its siblings make one transport of
several. They pipe into a chain like any other.

```ts {6-11}
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

const Base = Transport.layer(
  base.pipe(
    Transport.fallback([
      Transport.http("https://base.example"),
      Transport.http("https://mainnet.base.org"),
    ]),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));
```

## Returns

`Layer<Transport, Transport.UnknownChain, R>`

A layer that provides `Transport`, and `Subscriptions` when the transport of the chain can
push. It needs what that transport needs: an `HttpClient` for a chain alone and for
[`Transport.http`](/reference/transport/http), a `WebSocketConstructor` for
[`Transport.webSocket`](/reference/transport/web-socket).

## Parameters

### chain

- **Type:** `Chain.Chain`, or `Transport.Connected<R, Provided>`

The chain, as it is or piped into a transport. A `Transport.Connected` is what
`chain.pipe(Transport.http(url))` gives: the same chain, with the transport it is reached by.

| Type | Is |
| --- | --- |
| `Transport.Connector<R, Provided>` | the way to reach a node, for a chain to come: `(chain) => Transport.Connected<R, Provided>`. What `Transport.http(url)` and the others return |
| `Transport.Connected<R, Provided>` | a chain with its transport: every field of the chain, and `transport`, the layer that reaches its node |
| `Transport.Needs<Chain>` | what the transport of a chain needs: `R`, or an `HttpClient` for a chain alone |
| `Transport.Provides<Chain>` | what it provides: `Provided`, or `Transport` for a chain alone |

`connected.transport` is the layer of the node as it is, whatever its chain: nothing is
checked, and nothing of the chain is known to what reads through it. Provide
`Transport.layer(connected)`.

## What the chain sets

A transport given for a chain reads what the chain says of itself.

| The chain says | What reads it | What changes |
| --- | --- | --- |
| `id` | [`Transport.chainId`](/reference/transport/chains#chainid), and every signature | the chain id is known: the node is not asked `eth_chainId` again |
| `contracts.multicall3` | [`Call.all`](/reference/call/all), and every read merged with others | Multicall3 is asked at its address from the block it was deployed in. At an earlier block its code is placed for the length of the call, and the address is not asked first: the read starts at [tier 2](/reference/call/batching#the-three-tiers) |
| no `contracts.multicall3` | the same | the chain has none: the code is placed at every block, and the address is never asked |
| `blockTime` | [`Block.watch`](/reference/block) over HTTP | the node is asked at half that time from the first pause, and the parent of the first block is not read |

Each one is a default. What a program sets wins: the `multicall` of
[`Call.Batching`](/reference/call/batching), and [`Block.Interval`](/reference/block#interval).

A transport provided without a chain finds these out by asking: one more request the first
time, as the [diagram](#under-the-hood) shows.

## Behavior

- **The node is asked which chain it is on, when the layer is built.** One request,
  `eth_chainId`. A node on another chain fails the layer with
  [`TransportUnknownChain`](/reference/transport/chains#unknownchain), before anything is read
  from it.
- **A node that cannot be asked is not refused.** When that `eth_chainId` fails, the transport
  is used unchecked: its calls fail by themselves while the node is away.
- **A chain with nothing to reach it fails the layer.** No transport, and no URL in
  `rpc.http`: `TransportUnknownChain` says to give it one.
- **What the chain sets belongs to that transport.** A layer of your own that wraps the
  `Transport` service is another transport: it knows nothing of the chain, and asks as a
  transport provided alone does. Wrap the node before the chain, with
  [`Transport.fromLayer`](/reference/transport/from-layer).
- **Built where it is provided.** As every layer: provide it once, around the whole program.
  See [Transports](/guides/transports#provide-it-once).

## Errors

| Error | When |
| --- | --- |
| `TransportUnknownChain` | the node answers `eth_chainId` with another chain, or the chain has no transport and no public URL |

The failure is in the type of the layer. A program that cannot go on without its node lets it
fail there, and `Layer.orDie` removes it from the type.

## Under the hood

::Trace

:::::Requests
:::Phase{when="the layer is built"}
::Request{to="node" method="eth_chainId"}
::Case{when="the id of the chain" note="kept: the chain of the transport is known"}
::Case{when="another id" fails="`TransportUnknownChain`"}
::Case{when="no answer" note="the transport is used unchecked"}
:::
:::Phase{when="the first merged read, on a chain that says where Multicall3 is"}
::Request{to="node" method="eth_call(Multicall3.aggregate3)" note="at a block from `blockCreated` on. Earlier, the code is placed with the call"}
:::
:::Phase{when="the first merged read, on a chain with no Multicall3"}
::Request{to="node" method="eth_call" note="the code of Multicall3 placed for the length of the call"}
:::
::::Phase{when="the first merged read, on a transport provided without a chain"}
::Request{to="node" method="eth_call(Multicall3.aggregate3)"}
:::Case{when="`0x`: nothing is deployed there"}
::Request{to="node" method="eth_call" note="sent again, with the code placed. It is remembered for that transport"}
:::
::::
:::Phase{when="`Block.watch` over HTTP, on a chain that says its block time"}
::Request{to="node" method="eth_getBlockByNumber(latest, false)" repeat="at half the block time" note="the parent of the first block is not read"}
:::
:::::
