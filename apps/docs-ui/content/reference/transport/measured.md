---
title: Transport.measured
description: Spans and metrics for the requests of a transport, as a wrap a program asks for. Each request is a span named transport and its method, counted and timed with how it ended, its chain and the name of its transport, and never the URL or the params.
---

Spans and metrics for the requests of a transport. It is a
[wrap](/reference/transport/wrap): pipe it after the transport to measure. Nothing is
measured without it, and a program that does not name it ships none of it.

What a transport pushes is measured by
[`Transport.measuredSubscriptions`](/reference/transport/measured-subscriptions).

## Usage

```ts {8}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

const Base = Transport.layer(
  base.pipe(Transport.http("https://base.example"), Transport.measured),
).pipe(Layer.provide(FetchHttpClient.layer));

const block = await Eth.blockNumber().pipe(Effect.provide(Base), Effect.runPromise);
```

Each request of the transport is then recorded:

| What | Name | Says |
| --- | --- | --- |
| a span, of kind `client` | `transport` and the method: `transport eth_blockNumber` | when the request began and ended, and how |
| a counter | `ethect_transport_requests` | the requests that ended, and how each one did |
| a timer, in milliseconds | `ethect_transport_duration` | how long each one took |
| a counter | `ethect_transport_failures` | the requests that failed, and with what |

Each one has these attributes:

| Attribute | Holds | Such as |
| --- | --- | --- |
| `rpc.method` | the method | `eth_blockNumber` |
| `chain.id` | the id of the chain, as text | `8453` |
| `transport` | the name of the transport, and never its URL | `base.example`, `<redacted>` for a secret URL, `fallback(a.example, b.example)` |

And these, each where it applies:

| Attribute | On | Holds |
| --- | --- | --- |
| `outcome` | `ethect_transport_requests`, `ethect_transport_duration` | how the request ended: `ok`, `failure`, or `interrupted` for one that was given up |
| `error` | the span, `ethect_transport_failures` | on a failure, what failed: `RpcError`, `TransportError` |
| `error.code` | the span, `ethect_transport_failures` | on an `RpcError`, the code the node answered: `3` |

### Send them somewhere

The spans go to Effect's `Tracer`, and the metrics to Effect's registry of metrics. Anything
that exports those exports these: here the OTLP exporter of `effect/observability`.

```ts {12-15,18}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Otlp } from "effect/observability";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

const Base = Transport.layer(
  base.pipe(Transport.http("https://base.example"), Transport.measured),
);

const Telemetry = Otlp.layerJson({
  baseUrl: "http://localhost:4318",
  resource: { serviceName: "indexer" },
});

const App = Base.pipe(
  Layer.provideMerge(Telemetry),
  Layer.provide(FetchHttpClient.layer),
);

const block = await Eth.blockNumber().pipe(Effect.provide(App), Effect.runPromise);
```

### Read a metric yourself

[`Transport.metrics`](#metrics) holds the metrics as values. One series is one set of
attributes:

```ts {5-12}
import { Effect, Metric } from "effect";
import { Transport } from "@ethect/core";

/** How many `eth_call` the node of Base answered. */
const answered = Metric.value(
  Metric.withAttributes(Transport.metrics.requests, {
    "rpc.method": "eth_call",
    "chain.id": "8453",
    transport: "base.example",
    outcome: "ok",
  }),
).pipe(Effect.map(({ count }) => count));
```

The share of requests that fail is `outcome: "failure"` over the three outcomes, and the time
of those that were answered is `ethect_transport_duration` with `outcome: "ok"`.

### One node, or the whole

Around one member of a [merged transport](/reference/transport/fallback) it measures that
node. Around the merged transport it measures each request of the program once.

```ts {11-12,19}
import { flow } from "effect/Function";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

declare const main: string;
declare const backup: string;

// Each node: a request that fell back shows twice, once failed and once answered.
const each = base.pipe(
  Transport.fallback([
    flow(Transport.http(main), Transport.measured),
    flow(Transport.http(backup), Transport.measured),
  ]),
);

// The whole: one span and one count for each request, under the name of the whole.
const whole = base.pipe(
  Transport.fallback([Transport.http(main), Transport.http(backup)]),
  Transport.measured,
);
```

### Before or after another wrap

It measures what is under it. After a limit, the time includes the wait for a permit. Before
it, the time is the node's alone.

```ts {8,11}
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

declare const limited: Transport.Wrap;
declare const url: string;

// the node alone
const node = base.pipe(Transport.http(url), Transport.measured, limited);

// the node, and the wait before it
const felt = base.pipe(Transport.http(url), limited, Transport.measured);
```

## Returns

`Transport.Wrap`

A [wrap](/reference/transport/wrap#returns) that needs nothing: it pipes after a transport,
goes around the public URL of a chain that was given none, and composes with `flow` as a
member.

## metrics

- **Type:** `{ requests, duration, failures, subscriptions, pushed }`

`Transport.metrics`: the metrics of a transport, as values, for a program that reads them
itself. `Transport.measured` updates three of them.

| Field | Type | Name | Updated |
| --- | --- | --- | --- |
| `requests` | `Metric.Counter<number>` | `ethect_transport_requests` | by 1, when a request ends, with its `outcome` |
| `duration` | `Metric.Histogram<Duration>` | `ethect_transport_duration` | with the time the request took, when it ends, with its `outcome` |
| `failures` | `Metric.Counter<number>` | `ethect_transport_failures` | by 1, when a request fails, with `error` and `error.code` |

The two others, `subscriptions` and `pushed`, are updated by
[`Transport.measuredSubscriptions`](/reference/transport/measured-subscriptions#metrics).

`duration` is a timer of Effect: it records milliseconds, says so in a `time_unit` attribute,
and its buckets double from 0.5 ms.

## Behavior

- **It is asked for.** No transport records a metric by itself, and a program that does not
  name `Transport.measured` ships neither the metrics nor the wrap. Around `Transport.http` it
  adds 6.3 kB to a minified bundle, 2.2 kB gzipped: 1.1 kB are
  [the wrap](/reference/transport/wrap#behavior), and the rest is Effect's `Metric`. Around a
  `Transport.fallback` it adds 5.7 kB, 2.1 kB gzipped.
- **It measures requests, and ships nothing of streams.** A program over HTTP that names it
  ships no code for subscriptions: those have
  [a wrap of their own](/reference/transport/measured-subscriptions).
- **Neither the URL nor the params are written.** `transport` is the host of a URL, and
  `<redacted>` for a [secret URL](/reference/transport/http#url), or `<redacted:label>` when
  it has a label. An address, an amount or a signed transaction is in no attribute.
- **A request counts when it ends.** `requests` and `duration` are updated once for each
  request, with its `outcome`: `ok` for one that was answered, `failure` for one that failed,
  `interrupted` for one that was given up.
- **A request that was given up did not fail.** One that is interrupted, by a timeout or by a
  race, has the outcome `interrupted`. It is not in `failures`, and its span has no `error`.
- **A transport that dies failed.** A transport of your own that dies, where it should have
  failed, has the outcome `failure`, and `error` is `Defect`.
- **The span is inside the span of the call.** Each [method](/rpc/method#calling-a-method) already
  runs in a span named after it, `eth_call`. The span of `Transport.measured` is its child,
  `transport eth_call`, with the attributes: around the members of a fallback there is one for
  each node that was asked.
- **It measures every request that goes through it.** The `eth_chainId` of the layer, each
  [merged read](/reference/call/batching) as one `eth_call`, each call of a JSON-RPC batch on
  its own, and `eth_subscribe`. What a subscription pushes is not a request.
- **The metrics are those of the program.** One registry of metrics for every chain and every
  transport: the attributes tell them apart.

## Under the hood

::Trace

:::::Requests
::::Phase{when="a request"}
::Request{to="program" note="a span named `transport` and the method begins, with `rpc.method`, `chain.id` and `transport`"}
::Request{to="node" note="the request, as it was sent"}
:::Case{when="it answers"}
::Request{to="program" note="`ethect_transport_requests` and `ethect_transport_duration` are updated with `outcome: ok`, and the span ends"}
:::
:::Case{when="it fails"}
::Request{to="program" note="the same with `outcome: failure`, and `ethect_transport_failures`. `error` is set on the span, with `error.code` for the error of a node"}
:::
:::Case{when="the caller gives up"}
::Request{to="program" note="the same with `outcome: interrupted`. Nothing failed"}
:::
::::
:::::
