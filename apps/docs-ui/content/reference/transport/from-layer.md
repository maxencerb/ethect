---
title: Transport.fromLayer
description: A layer of your own as the transport of a chain. A transport you wrote, or the mock of a test, pipes into a chain like Transport.http, and is checked against the chain like any other.
---

A layer of your own as the transport of a chain: a transport you wrote, or the mock of a test.
It makes of the layer what [`Transport.http(url)`](/reference/transport/http) is: the way to
reach a node, for a chain to come.

## Usage

```ts {17}
import { Effect, Layer } from "effect";
import { Call, RpcError, Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

const answers: Record<string, unknown> = {
  eth_chainId: "0x2105", // 8453, Base
  eth_blockNumber: "0x10",
};

/** Answers from a table, without a network. */
const Canned = Layer.succeed(Transport.Transport)({
  request: (method) =>
    method in answers
      ? Effect.succeed(answers[method])
      : Effect.fail(RpcError.fromWire({ code: -32601, message: `Method ${method} not found` })),
});

const Base = Transport.layer(base.pipe(Transport.fromLayer(Canned)));

const block = await Call.read(Call.blockNumber).pipe(
  Effect.provide(Base),
  Effect.runPromise,
); // 16n
```

The layer is one node. It is not told the chain: [`Transport.layer`](/reference/transport/layer)
and [`Transport.chains`](/reference/transport/chains) check that the node is on the chain it
is piped into, as they do for every transport.

### Around another transport

A transport that adds something to another one is a
[`Transport.wrap`](/reference/transport/wrap). It is given each request of the transport it
is around, and sends it on.

```ts {7-10,13}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

/** Logs every call of the transport it is around. */
const logged = Transport.wrap({
  request: (request, next) =>
    next(request).pipe(Effect.tap(() => Effect.log(request.method))),
});

const Base = Transport.layer(
  base.pipe(Transport.http("https://base.example"), logged),
).pipe(Layer.provide(FetchHttpClient.layer));
```

A wrap pipes after any transport, a layer of your own included:
`base.pipe(Transport.fromLayer(Mine), logged)`. What a layer pushes is wrapped by
[`Transport.wrapSubscriptions`](/reference/transport/wrap-subscriptions).

### A layer that pushes

A layer that provides [`Subscriptions`](/reference/transport#subscriptions) too gives a
transport that pushes.

```ts {7-8}
import { Layer } from "effect";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

declare const Tunnel: Layer.Layer<Transport.Transport | Transport.Subscriptions>;

const Base = Transport.layer(base.pipe(Transport.fromLayer(Tunnel)));
// Layer<Transport | Subscriptions, Transport.UnknownChain>
```

[Custom transports](/guides/custom-transports#serve-subscriptions) writes such a layer.

### With others

A layer of your own is a member like any other.

```ts {7-9}
import { Layer } from "effect";
import { Transport } from "@ethect/core";

declare const Mine: Layer.Layer<Transport.Transport>;

// Yours first, and the URL when it fails.
const either = Transport.fallback([
  Transport.fromLayer(Mine),
  Transport.http("https://base.example"),
]);
```

## Returns

`Transport.Connector<R>`, or `Transport.Connector<R, Transport | Subscriptions>` for a layer
that pushes.

The way to reach a node, for a chain to come. `R` is what the layer needs: it is what the
layer of the chain needs.

## Parameters

### transport

- **Type:** `Layer<Transport, never, R>`, or `Layer<Transport | Subscriptions, never, R>`

The layer. It cannot fail to be built: one that can does not compile. Say first what happens
when it fails, with `Layer.orDie` or `Layer.catch`.

```ts {7-8,11}
import { Layer } from "effect";
import { Transport } from "@ethect/core";

declare const Mine: Layer.Layer<Transport.Transport, "NoTunnel">;

const refused = Transport.fromLayer(
  // a layer that can fail
  // @ts-expect-error
  Mine,
);
const accepted = Transport.fromLayer(Layer.orDie(Mine));
```

## Behavior

- **The layer is asked which chain it is on.** `Transport.layer` and `Transport.chains` send
  it `eth_chainId` once. A layer that answers another chain is refused with
  [`TransportUnknownChain`](/reference/transport/chains#unknownchain).
- **A layer that does not answer `eth_chainId` is not refused.** A mock that fails every
  method it does not know is used unchecked.
- **What the chain sets applies to it.** The layer is the transport of the chain: reads
  through it know [where Multicall3 is and how often blocks come](/reference/transport/layer#what-the-chain-sets).
  A wrapper put around the built `Transport`, after the chain, is another transport: it knows
  nothing of the chain. A [`Transport.wrap`](/reference/transport/wrap) is put before the
  layer is built, and is the transport of the chain.
- **Its name is `custom`.** Where a transport is named, as the `name` of a
  [member](/reference/transport/fallback#route), a layer of your own has no host to show.
- **Built with the layer of the chain.** Once for `Transport.layer`, and the first time its
  chain is used for `Transport.chains`. What it keeps, a counter or a cache, lives as long.

## Under the hood

::Trace

::::Requests
:::Phase{when="the layer of the chain is built"}
::Request{to="other" label="your layer" method="eth_chainId"}
::Case{when="the id of the chain" note="kept: the chain of your layer is known"}
::Case{when="another id" fails="`TransportUnknownChain`"}
::Case{when="a failure" note="your layer is used unchecked"}
:::
:::Phase{when="every request after that"}
::Request{to="other" label="your layer" method="request(method, params)" note="as the program sent it"}
:::
::::
