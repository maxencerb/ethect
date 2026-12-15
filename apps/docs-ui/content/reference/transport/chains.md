---
title: Transport.chains
description: Every chain of an app, as a list, each with its node. Transport.on says which chain a part of a program is on.
---

Every chain of an app, each with its node. [`Transport.on`](#on) says which chain a part of a
program is on, and [`Transport.chainId`](#chainid) gives the chain of the transport in
context.

## Usage

```ts {8-11,14-15}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

// Every chain the program reads: mainnet at this URL, and Base at its public one.
const Chains = Transport.chains([
  mainnet.pipe(Transport.http("https://rpc.example.com")),
  base,
]).pipe(Layer.provide(FetchHttpClient.layer));

const program = Effect.gen(function* () {
  const onMainnet = yield* Eth.blockNumber().pipe(Transport.on(mainnet));
  const onBase = yield* Eth.blockNumber().pipe(Transport.on(base));
  return { onMainnet, onBase };
});

const heights = await program.pipe(Effect.provide(Chains), Effect.runPromise);
```

An app on one chain provides [`Transport.layer`](/reference/transport/layer), and needs none
of this. An app on several provides `Transport.chains`, and each part of the program says
which chain it is on.

The chains come from [`@ethect/core/chains`](/reference/chains), or from
[`Chain.make`](/reference/chain) for one that is not there.

### A program that does not say its chain does not compile

`Transport.chains` provides `Transport.Chains`, and no `Transport`. A call that is on no chain
still needs its transport, so it cannot run.

```ts {12,15-16}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

const Chains = Transport.chains([mainnet, base]).pipe(
  Layer.provide(FetchHttpClient.layer),
);

// Effect<bigint, …, Transport>: the chains were provided, and they are no transport
const height = Eth.blockNumber().pipe(Effect.provide(Chains));

// A program with a requirement left cannot run.
// @ts-expect-error
Effect.runPromise(height);
```

### A chain known only when the program runs

`Transport.on` also takes the id of a chain, so the chain can come from a wallet, a route or
a form. A chain the app has no node for fails with
[`TransportUnknownChain`](#unknownchain).

```ts {7-10}
import { Effect } from "effect";
import { Transport } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

/** The height of the chain a wallet is on, or `undefined` where the app has no node. */
const heightOf = (chainId: number) =>
  Eth.blockNumber().pipe(
    Transport.on(chainId),
    Effect.catchTag("TransportUnknownChain", () => Effect.succeed(undefined)),
  );
// Effect<bigint | undefined, Method.Error, Transport.Chains>
```

### A URL with a key in it

Read it from the environment as a secret, and give it as it is. See
[the `url` of `Transport.http`](/reference/transport/http#url).

```ts {8-9}
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";

const Chains = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("MAINNET_RPC_URL");
    return Transport.chains([mainnet.pipe(Transport.http(url)), base]);
  }),
).pipe(Layer.provide(FetchHttpClient.layer));
// Layer<Transport.Chains, ConfigError>
```

### Several nodes for a chain

[`Transport.fallback`](/reference/transport/fallback) and its siblings make one transport of
several. They pipe into a chain like any other.

```ts {9-14}
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";

const Chains = Transport.chains([
  mainnet,
  // your node first, and the public URL when it fails
  base.pipe(
    Transport.fallback([
      Transport.http("https://base.example"),
      Transport.http("https://mainnet.base.org"),
    ]),
  ),
]).pipe(Layer.provide(FetchHttpClient.layer));
```

### A list in a variable

The list is an array like another: kept in a variable, built from a config, or mapped. Its
layer still says what each of its transports needs.

```ts {7,9,13,17}
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";

// a chain alone, and a chain with its transport
const chains = [mainnet, base.pipe(Transport.webSocket("wss://base.example"))];

const Chains = Transport.chains(chains);
// Layer<Transport.Chains, never, HttpClient | WebSocketConstructor>

// every chain measured
const Measured = Transport.chains(chains.map(Transport.measured));
// Layer<Transport.Chains, never, HttpClient | WebSocketConstructor>

// An HTTP client is not enough: the WebSocket of Base is still needed.
const Half = Chains.pipe(Layer.provide(FetchHttpClient.layer));
// Layer<Transport.Chains, never, WebSocketConstructor>
```

A chain with its transport is no `Chain.Chain`: the type of the list keeps the two apart, and
with them what each transport needs. See [`Chain.Any`](/reference/chain#any).

| The list is typed | `Transport.chains` |
| --- | --- |
| by what is in it, as above | takes it, and its layer needs what the transports need |
| `Array<Chain.Chain>` | takes it: every chain is alone, and asked at its public URL. A chain with a transport does not go in such a list |
| `Array<Chain.Any>` | does not compile: the list no longer says how its chains are reached |

## Returns

`Layer<Transport.Chains, never, R>`

A layer that provides `Transport.Chains`, and needs what its transports need: an `HttpClient`
for a chain alone and for [`Transport.http`](/reference/transport/http), a
`WebSocketConstructor` for [`Transport.webSocket`](/reference/transport/web-socket).

## Parameters

### chains

- **Type:** `ReadonlyArray<Chain.Chain | Transport.Connected<R, Provided>>`

The chains, each as it is or piped into a transport.

| Entry | Its node |
| --- | --- |
| `base` | asked over HTTP, at the first URL of `rpc.http`. A public URL is rate limited: it is for trying something |
| `base.pipe(Transport.http(url))` | the one at `url`. Any transport fits: a socket, several [as one](/reference/transport/fallback), one [of your own](/reference/transport/from-layer) |

A transport that can push gives its [`Subscriptions`](/reference/transport#subscriptions) to
what is on its chain.

```ts {8-9,11}
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";

const Chains = Transport.chains([
  mainnet.pipe(Transport.webSocket("wss://rpc.example.com/ws")),
  base.pipe(Transport.http("https://base.example", { batch: {} })),
]).pipe(
  Layer.provide([Socket.layerWebSocketConstructorGlobal, FetchHttpClient.layer]),
);
```

Of two entries with the same id, the last one is the chain.

## on

Says which chain a part of a program is on: the node of that chain is the `Transport` of
everything inside.

```ts {9,14}
import { Effect, Stream } from "effect";
import { Block, Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

// An effect: both reads go to the node of Base.
const onBase = Effect.all([Eth.blockNumber(), Eth.gasPrice()], {
  concurrency: "unbounded",
}).pipe(Transport.on(base));

// A stream: the blocks of mainnet, said by its id.
const blocks = Block.watch.pipe(
  Stream.map((head) => head.number),
  Transport.on(1),
);
```

Put it around a whole part of the program, not around each call: everything inside is on
that chain.

### Returns

[`Transport.On<Self>`](/reference/transport#types): the effect or the stream it was given,
which now needs `Transport.Chains` in place of `Transport`, and can fail with
[`TransportUnknownChain`](#unknownchain).

| Given | Returns |
| --- | --- |
| `Effect<A, E, Transport \| R>` | `Effect<A, E \| Transport.UnknownChain, Transport.Chains \| R>` |
| `Stream<A, E, Transport \| R>` | `Stream<A, E \| Transport.UnknownChain, Transport.Chains \| R>` |

### Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| `chain` | `Chain.Any \| number` | The chain, alone or with a transport, or its id. Only the id is read: the node is the one `Transport.chains` was given for that id, whatever the chain here is piped into. An id that is not in the list fails with [`TransportUnknownChain`](#unknownchain). |

## chainId

- **Type:** `Effect<number, Transport.Error, Transport>`

The chain id of the transport in context.

```ts {7}
import { Effect } from "effect";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

const program = Effect.gen(function* () {
  // 8453, and the node is not asked
  const chainId = yield* Transport.chainId;
  return `on chain ${chainId}`;
}).pipe(Transport.on(base));
```

| The transport | The chain id is | The node is asked |
| --- | --- | --- |
| given for a chain, by `Transport.layer` or `Transport.chains` | the `id` of that chain | never: it was checked when the transport was built |
| provided without a chain | what the node answers `eth_chainId` | once: the answer is kept for as long as the transport lives |

A failure is not kept: the next time it is read, the node is asked again.

## UnknownChain

- **Type:** `Transport.UnknownChain`

A chain the program has no node for, or a node that is not on the chain it was given for.

| Property | Type | Holds |
| --- | --- | --- |
| `_tag` | `"TransportUnknownChain"` | the tag `Effect.catchTag` matches |
| `chainId` | `number` | the chain that was asked for |
| `message` | `string` | which of the two cases, with the chains involved |

The class is no Schema: [`Err.schema(Transport.UnknownChain)`](/reference/err/schema) is its
Schema. It is written as
`{ "_tag": "TransportUnknownChain", "chainId": 10, "message": "No transport was given for chain 10: …" }`
and read back as a `Transport.UnknownChain`. `new` checks nothing: with fields of their types, it never throws. Its tag was `"UnknownChain"`
in 0.1.0-alpha.0.

| When | `message` |
| --- | --- |
| `Transport.on(10)` and chain 10 is not in the list | `No transport was given for chain 10: Transport.chains has 1, 8453` |
| the transport given for chain 1 answers `eth_chainId` with another chain | `The transport given for chain 1 is on chain 8453` |
| a chain was given no transport, and has no URL in `rpc.http` | `Chain 10 has no transport and no public URL: give it one, as in chain.pipe(Transport.http(url))` |

## Behavior

- **Each transport is built the first time its chain is used.** A chain nobody is on opens no
  connection. Built once, a transport is kept until the layer is closed, and closed with it.
- **Built once under concurrent use.** Fifty reads that start together on a chain share the
  one transport, so calls made together can still leave [as one batch](/rpc/guides/batching).
- **The node is asked which chain it is on, once.** The first use of a transport sends
  `eth_chainId`. A node on another chain is refused with `TransportUnknownChain`, on that use
  and on every later one, before anything is read from it.
- **A node that cannot be asked is not refused.** When that first `eth_chainId` fails, the
  transport is used unchecked: its calls fail by themselves while the node is away.
- **The chain sets the defaults of its transport.** Where Multicall3 is, and how often blocks
  come: see [what the chain sets](/reference/transport/layer#what-the-chain-sets).
- **What is inside sees its chain only.** Under `Transport.on`, the `Transport` and the
  `Subscriptions` are those of the chain. A chain that cannot push hides the `Subscriptions`
  of a chain around it.
- **Shared blocks.** [`Block.watch`](/reference/block) is one stream per transport, so one
  per chain, shared by every part of the program on that chain.
- **What the transports need is taken where the layer is provided.** The `HttpClient` of the
  transports is the one `Transport.chains` was built with.

## Errors

| Error | From | When |
| --- | --- | --- |
| `TransportUnknownChain` | `Transport.on` | the chain is not in the list, its node is on another chain, or it has nothing to reach it |
| `RpcError`, `TransportError` | `Transport.chainId` | a transport provided without a chain could not say its chain |

Building the layer does not fail: a node that is away shows when it is used.

## Under the hood

::Trace

Only the `Transport` of the chain is asked.

::::Requests
:::Phase{when="`Transport.on(base)`, the first time anything is on that chain"}
::Request{to="program" note="the transport of Base is built: the one it was piped into, or HTTP at its public URL"}
::Request{to="node" method="eth_chainId"}
::Case{when="`0x2105`" note="kept, with what the chain says of itself"}
::Case{when="another id" fails="`TransportUnknownChain`"}
::Case{when="no answer" note="the transport is used unchecked"}
:::
:::Phase{when="`Transport.on(base)`, every other time"}
::Request{to="program" note="nothing is sent"}
:::
:::Phase{when="`Transport.chainId` under `Transport.on(base)`"}
::Request{to="program" note="nothing is sent"}
:::
:::Phase{when="`Transport.chainId` on a transport provided without a chain"}
::Request{to="node" method="eth_chainId" note="the first time, then nothing"}
:::
::::
