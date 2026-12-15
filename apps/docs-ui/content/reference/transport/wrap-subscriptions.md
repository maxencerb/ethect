---
title: Transport.wrapSubscriptions
description: A transport around another one, for what it pushes. wrapSubscriptions is given each subscription of the transport it wraps, as the stream of the times a node takes it, so logging, counting or changing what is pushed is a few lines.
---

A transport around another one, for what it pushes. It is given each subscription of the
transport it wraps, as the stream of the times a node takes it: to log each one, to count
what is pushed, or to change what is asked for.

| Field | Is given | Gives back |
| --- | --- | --- |
| [`subscribe`](#subscribe) | the params of each subscription, `next` to open it, and `{ chain, transport, model }` | the stream of the times the node takes it |
| [`init`](#init-optional) | `{ chain, transport }`, once for each transport that pushes | an effect: what it makes is the `model` of `subscribe` |

The requests of a transport have a wrap of their own,
[`Transport.wrap`](/reference/transport/wrap).
[`Transport.measuredSubscriptions`](/reference/transport/measured-subscriptions) is a wrap of
subscriptions of the library: two counters.

## Usage

```ts {7-14,17}
import { Effect, Layer, Stream } from "effect";
import { Socket } from "effect/socket";
import { Block, Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

/** Logs each time a node takes a subscription. */
const watched = Transport.wrapSubscriptions({
  subscribe: (params, next, { chain, transport }) =>
    next(params).pipe(
      Stream.tap((opened) =>
        Effect.log(`${chain.name} ${transport} ${String(params[0])} as ${opened.id}`),
      ),
    ),
});

const Base = Transport.layer(
  base.pipe(Transport.webSocket("wss://base.example"), watched),
).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal));

const head = await Block.watch.pipe(Stream.runHead, Effect.provide(Base), Effect.runPromise);
// Base base.example newHeads as 0x9ce59a13059e417087c02d3236a0b1cc
```

`next(params)` is the stream of the times the node takes the subscription: a
[`Transport.Opened`](/reference/transport#opened) each time, with the `id` the node answered
and the `items` it pushes. One comes when the subscription is made, and one more on each
connection that replaces a lost one.

### What is pushed

The `items` of each `Transport.Opened` are a stream. Give back another one to read them, or
to change them.

```ts {7-17}
import { Metric, Stream } from "effect";
import { Transport } from "@ethect/core";

const logs = Metric.counter("app_logs_pushed");

/** Counts the logs a node pushes. */
const counted = Transport.wrapSubscriptions({
  subscribe: (params, next) =>
    params[0] !== "logs"
      ? next(params)
      : next(params).pipe(
          Stream.map((opened) => ({
            ...opened,
            items: opened.items.pipe(Stream.tap(() => Metric.update(logs, 1))),
          })),
        ),
});
```

An item is what the node pushed, undecoded: [`Block.watch`](/reference/block),
[`Ev.watch`](/reference/ev) and the typed kinds decode it after.

### Change what is asked for

`params` are those of `eth_subscribe`, and `next` takes the ones to send.

```ts {5-11}
import { Transport } from "@ethect/core";

/** Every subscription to logs is to the logs of one pool. */
const onlyPool = Transport.wrapSubscriptions({
  subscribe: (params, next) =>
    params[0] === "logs"
      ? next([
          "logs",
          { ...(params[1] as object), address: "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640" },
        ])
      : next(params),
});
```

### Keep a model

`init` is the one of [`Transport.wrap`](/reference/transport/wrap#keep-a-model): it is told
`{ chain, transport }`, and what its effect makes is the `model` of `subscribe`.

```ts {6-21}
import { Effect, Ref, Stream } from "effect";
import { Transport } from "@ethect/core";

/** Says each minute how many subscriptions each transport holds. */
const reported = Transport.wrapSubscriptions({
  init: ({ chain, transport }) =>
    Effect.gen(function* () {
      const count = yield* Ref.make(0);
      yield* Effect.forkScoped(
        Ref.get(count).pipe(
          Effect.flatMap((open) => Effect.log(`${chain.name} ${transport}: ${open} open`)),
          Effect.delay("1 minute"),
          Effect.forever,
        ),
      );
      return count;
    }),
  subscribe: (params, next, { model: count }) =>
    Stream.unwrap(Effect.as(Ref.update(count, (open) => open + 1), next(params))).pipe(
      Stream.ensuring(Ref.update(count, (open) => open - 1)),
    ),
});
```

### Where it goes

It pipes as a wrap of requests does, and with one.

```ts {12,15,18-25,28}
import { flow } from "effect/Function";
import { Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";

declare const watched: Transport.Wrap;
declare const logged: Transport.Wrap;
declare const main: string;
declare const backup: string;
declare const socket: string;

// after a transport that pushes
const one = base.pipe(Transport.webSocket(socket), watched);

// with a wrap of requests, in either order
const both = base.pipe(Transport.webSocket(socket), watched, logged);

// around one member, with `flow`, or around several transports as one
const member = Transport.fallback([
  flow(Transport.webSocket(socket), watched),
  Transport.http(backup),
]);
const whole = base.pipe(
  Transport.fallback([Transport.webSocket(socket), Transport.http(backup)]),
  watched,
);

// on a transport that does not push: it compiles, and `subscribe` is never called
const never = mainnet.pipe(Transport.http(main), watched);
```

The same wrap goes on every chain of an app, the ones over HTTP included:
`Transport.chains(chains.map(watched))`.

## Returns

`Transport.Wrap<R>`

A function of a chain that gives the chain with its transport wrapped, as
[`Transport.wrap`](/reference/transport/wrap#returns) gives.

- It needs what the transport it wraps needs, and `R`: what `init` and `subscribe` need. The
  scope of the layer is given to `init`, and is not in `R`.
- It provides what the transport it wraps provides. It does not make a transport push:
  around HTTP, the layer has no `Subscriptions`.

## Parameters

One object.

### init (optional)

- **Type:** `(where: { chain: Chain.Any, transport: string }) => Effect<Model, never, R | Scope>`
- **Default:** none: `model` is `undefined`

Makes what the wrap remembers. It is called once for each transport that pushes, when its
layer is built, and told which one. The effect runs in the scope of that layer, and cannot
fail. Write it [before `subscribe`](/reference/transport/wrap#init-optional).

### subscribe

- **Type:** `(params: ReadonlyArray<unknown>, next: (params: ReadonlyArray<unknown>) => Stream<Transport.Opened, Transport.Error>, self: Transport.Self<Model>) => Stream<Transport.Opened, Transport.Error, R>`

Called for each subscription of a transport that pushes, whether the program reads
`subscribe` or `opened`. `params` are those of `eth_subscribe`: the kind first, `newHeads` or
`logs`, then its filter. `next` opens the subscription on the transport that is wrapped, and
`self` is [`{ chain, transport, model }`](/reference/transport/wrap#self).

It fails as a transport fails, with an `RpcError` or a `TransportError`: a failure of another
type does not compile.

## Behavior

- **Both members are made of what you give back.** The `opened` of
  [`Subscriptions`](/reference/transport#subscriptions) is that stream, and `subscribe` is
  its items: `Block.watch`, `Ev.watch` and `Eth.subscribe` all go through the wrap.
- **Nothing runs on a transport that does not push.** Neither `init` nor `subscribe`, and the
  layer still does not provide `Subscriptions`.
- **It is called once for each subscription.** A connection that is replaced does not call
  `subscribe` again: the stream of `next` emits one more `Transport.Opened`.
- **The requests go by.** `eth_subscribe` and `eth_unsubscribe` are requests: a
  [`Transport.wrap`](/reference/transport/wrap#subscriptions) is given them, wherever it is
  written among the wraps of the chain.
- **The last wrap written is asked first.** In `chain.pipe(Transport.webSocket(url), a, b)` a
  subscription goes to `b`, then to `a`, then to the node.
- **The model is of one transport.** As a member of several transports as one, each member
  that pushes has its own.
- **A secret URL stays secret.** `transport` is `<redacted>`, and the failures `subscribe`
  sees are already [written without the URL](/reference/transport/http#url).
- **As a member, it comes with its transport.** `flow(Transport.webSocket(url), watched)` is a
  member. A wrap alone in the list of a merged transport does not compile.
- **It ships the streams it follows.** Around `Transport.http` it adds 11.2 kB to a minified
  bundle, 3.9 kB gzipped, which is why it is not part of `Transport.wrap`. A WebSocket and a
  merged transport already ship most of it: around `Transport.webSocket` it adds 1.1 kB, and
  around a `Transport.fallback` 0.7 kB.

## Errors

It adds no failure of its own.

| Error | When |
| --- | --- |
| a `Transport.Error` | what the stream `subscribe` gives fails with: the failure of the node, or one it made |

## Under the hood

::Trace

:::::Requests
:::Phase{when="the layer is built, for a transport that pushes"}
::Request{to="program" note="the transport that is wrapped is built, then `init` is called with `{ chain, transport }`, once"}
:::
::::Phase{when="a subscription"}
::Request{to="program" label="`subscribe`" note="called with the params, `next` and `{ chain, transport, model }`"}
:::Case{when="the stream of `next` runs"}
::Request{to="node" method="eth_subscribe" note="a `Transport.Opened` comes when it answers, with the `id` and the `items`"}
:::
:::Case{when="the connection is replaced"}
::Request{to="node" method="eth_subscribe" note="again, and one more `Transport.Opened` comes"}
:::
::Request{to="node" method="eth_unsubscribe" note="when the stream ends"}
::::
:::Phase{when="a request"}
::Request{to="node" note="as it was sent: the wrap is not around it"}
:::
:::Phase{when="the layer is closed"}
::Request{to="program" note="what `init` forked is interrupted, then the transport that is wrapped is closed"}
:::
:::::
