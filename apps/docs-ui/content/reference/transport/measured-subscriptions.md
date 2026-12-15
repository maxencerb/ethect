---
title: Transport.measuredSubscriptions
description: Metrics for what a transport pushes, as a wrap a program asks for. Each time a node takes a subscription and each item it pushes is counted, with the kind of the subscription, its chain and the name of its transport, and never the URL or a filter.
---

Metrics for what a transport pushes. It is a
[wrap of subscriptions](/reference/transport/wrap-subscriptions): pipe it after a transport
that pushes. Nothing is counted without it, and a program that does not name it ships none of
it.

The requests of a transport are measured by
[`Transport.measured`](/reference/transport/measured).

## Usage

```ts {7}
import { Effect, Layer, Stream } from "effect";
import { Socket } from "effect/socket";
import { Block, Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

const Base = Transport.layer(
  base.pipe(Transport.webSocket("wss://base.example"), Transport.measuredSubscriptions),
).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal));

const heads = await Block.watch.pipe(
  Stream.take(3),
  Stream.runCollect,
  Effect.provide(Base),
  Effect.runPromise,
);
```

Each subscription of the transport is then counted:

| What | Name | Counts |
| --- | --- | --- |
| a counter | `ethect_transport_subscriptions` | each time a node takes a subscription: when it is made, and again on each connection that replaces a lost one |
| a counter | `ethect_transport_pushed` | each item a node pushes |

Both have the same attributes:

| Attribute | Holds | Such as |
| --- | --- | --- |
| `kind` | what is subscribed to: the first param of `eth_subscribe` | `newHeads`, `logs` |
| `chain.id` | the id of the chain, as text | `8453` |
| `transport` | the name of the transport, and never its URL | `base.example`, `<redacted>` for a secret URL, `fallback(a.example, b.example)` |

### Requests and subscriptions

The two wraps go together, in either order: one measures the requests, `eth_subscribe` among
them, and the other what follows.

```ts {8-9}
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

declare const url: string;

const Base = base.pipe(
  Transport.webSocket(url),
  Transport.measured,
  Transport.measuredSubscriptions,
);
```

### Read a metric yourself

[`Transport.metrics`](#metrics) holds the two counters as values. One series is one set of
attributes:

```ts {5-11}
import { Effect, Metric } from "effect";
import { Transport } from "@ethect/core";

/** How many times the node of Base had to take the subscription to new blocks. */
const taken = Metric.value(
  Metric.withAttributes(Transport.metrics.subscriptions, {
    kind: "newHeads",
    "chain.id": "8453",
    transport: "base.example",
  }),
).pipe(Effect.map(({ count }) => count));
```

A count that grows while the program holds one subscription is a connection that keeps being
replaced.

### One node, or the whole

Around one member of a [merged transport](/reference/transport/fallback) it counts what that
node pushes, under the name of the node. Around the merged transport it counts what the
program is pushed, under the name of the whole.

```ts {11,19}
import { flow } from "effect/Function";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

declare const socket: string;
declare const backup: string;

// The node: `transport` is its host.
const node = base.pipe(
  Transport.fallback([
    flow(Transport.webSocket(socket), Transport.measuredSubscriptions),
    Transport.http(backup),
  ]),
);

// The whole: `transport` is `fallback(…)`.
const whole = base.pipe(
  Transport.fallback([Transport.webSocket(socket), Transport.http(backup)]),
  Transport.measuredSubscriptions,
);
```

## Returns

`Transport.Wrap`

A [wrap of subscriptions](/reference/transport/wrap-subscriptions#returns) that needs
nothing: it pipes after a transport, and composes with `flow` as a member.

## metrics

- **Type:** `{ requests, duration, failures, subscriptions, pushed }`

`Transport.metrics`: the metrics of a transport, as values, for a program that reads them
itself. `Transport.measuredSubscriptions` updates two of them.

| Field | Type | Name | Updated |
| --- | --- | --- | --- |
| `subscriptions` | `Metric.Counter<number>` | `ethect_transport_subscriptions` | by 1, each time a node takes a subscription |
| `pushed` | `Metric.Counter<number>` | `ethect_transport_pushed` | by 1, for each item a node pushes |

The three others are updated by
[`Transport.measured`](/reference/transport/measured#metrics).

## Behavior

- **It is asked for.** No transport counts what it pushes by itself, and
  `Transport.measured` does not either: a program that does not name
  `Transport.measuredSubscriptions` ships neither the two counters nor the wrap. Around
  `Transport.webSocket` it adds 4.2 kB to a minified bundle, 1.4 kB gzipped, and around a
  `Transport.fallback` 5.1 kB, 1.7 kB gzipped.
- **Only the kind is written.** `kind` is the first param of `eth_subscribe`. What follows
  it, the addresses and the topics of a filter of logs, is in no attribute. Neither is the
  URL: `transport` is the host, and `<redacted>` for a
  [secret URL](/reference/transport/http#url).
- **A kind that is no text is `unknown`.** A subscription whose first param is not a string
  is counted under `kind: unknown`.
- **A subscription that is taken again counts again.** When a connection drops, the library
  subscribes again on the next one: `ethect_transport_subscriptions` counts that too.
- **An item counts as it passes.** Each item is counted on its way to whoever reads the
  subscription, before it is decoded.
- **It does nothing on a transport that does not push.** Around HTTP it compiles, counts
  nothing, and the layer still has no `Subscriptions`. A transport that
  [polls for new blocks](/reference/block) makes requests, not subscriptions.
- **It opens no span.** A subscription lasts as long as its stream. The `eth_subscribe` that
  starts it is a request, and has the span of [`Transport.measured`](/reference/transport/measured).
- **The metrics are those of the program.** One registry of metrics for every chain and every
  transport: the attributes tell them apart.

## Under the hood

::Trace

:::::Requests
::::Phase{when="a subscription, on a transport that pushes"}
::Request{to="node" method="eth_subscribe" note="as it was sent"}
:::Case{when="the node takes it"}
::Request{to="program" note="`ethect_transport_subscriptions` is updated, with `kind`, `chain.id` and `transport`"}
:::
:::Case{when="the node pushes an item"}
::Request{to="program" note="`ethect_transport_pushed` is updated, and the item goes on as it came"}
:::
:::Case{when="the connection is replaced"}
::Request{to="node" method="eth_subscribe" note="again: `ethect_transport_subscriptions` is updated once more when the node takes it"}
:::
::::
:::::
