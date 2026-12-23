---
title: Transport.wrap
description: A transport around another one. wrap is given each request of the transport it wraps, with a model made once for each transport, so a log, a limit, a cache or a route is a few lines.
---

A transport around another one. It is given each request of the transport it wraps, and sends
it on, changed or not, or answers it. A log, a limit on the requests under way, a cache, a
call sent as another one: each is a few lines.

| Field | Is given | Gives back |
| --- | --- | --- |
| [`request`](#request) | each request, `next` to send it on, and `{ chain, transport, model }` | the answer |
| [`init`](#init-optional) | `{ chain, transport }`, once for each transport | an effect: what it makes is the `model` of `request` |

It wraps requests only. What a transport pushes has a wrap of its own,
[`Transport.wrapSubscriptions`](/reference/transport/wrap-subscriptions).
[`Transport.measured`](/reference/transport/measured) is a wrap of the library: spans and
metrics.

## Usage

```ts {7-13,16}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

/** Logs each request that was answered: its chain, where it went and its method. */
const logged = Transport.wrap({
  request: (request, next, { chain, transport }) =>
    next(request).pipe(
      Effect.tap(() => Effect.log(`${chain.name} ${transport} ${request.method}`)),
    ),
});

const Base = Transport.layer(
  base.pipe(Transport.http("https://base.example"), logged),
).pipe(Layer.provide(FetchHttpClient.layer));

const block = await Eth.blockNumber().pipe(Effect.provide(Base), Effect.runPromise);
// Base base.example eth_chainId       the check of the layer
// Base base.example eth_blockNumber
```

A wrap pipes after a transport. The program does not change: it reads a `Transport`.

### Where a wrap goes

```ts {11,14,17,20,23}
import { flow } from "effect/Function";
import { Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";

declare const logged: Transport.Wrap;
declare const limited: Transport.Wrap;
declare const main: string;
declare const backup: string;

// after a transport
const one = base.pipe(Transport.http(main), logged);

// a chain that was given no transport: around its public URL
const open = mainnet.pipe(logged);

// around several transports as one: each request of the program, once
const whole = base.pipe(Transport.fallback([Transport.http(main), Transport.http(backup)]), logged);

// around one member: `flow` makes one transport of a transport and a wrap
const member = Transport.fallback([flow(Transport.http(main), limited), Transport.http(backup)]);

// one after another: the last one written is asked first
const both = base.pipe(Transport.http(main), limited, logged);
```

Each result is a chain with its transport, for [`Transport.layer`](/reference/transport/layer)
or [`Transport.chains`](/reference/transport/chains).

### Keep a model

`init` gives an effect. What the effect makes is the `model` that `request` is given.

```ts {7-10,15-16}
import { Semaphore } from "effect";
import { flow } from "effect/Function";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

/** At most 8 requests under way to each node. */
const limited = Transport.wrap({
  init: () => Semaphore.make(8),
  request: (request, next, { model: permits }) => permits.withPermits(1)(next(request)),
});

const Mainnet = Transport.layer(
  mainnet.pipe(
    Transport.fallback([
      flow(Transport.http("https://a.example"), limited),
      flow(Transport.http("https://b.example"), limited),
    ]),
  ),
);
```

The model is made once for each transport the wrap is around, and never shared: here each
node has 8 permits of its own.

| The wrap is around | `init` runs |
| --- | --- |
| the transport of a `Transport.layer` | once, when the layer is built |
| a chain of `Transport.chains` | once for that chain, the first time the chain is used |
| a member of a merged transport | once for that member, when the merged transport is built |
| two transports, as the same constant | once for each: what one counts, the other does not see |

### A model that runs

`init` is told which transport it is for, as `{ chain, transport }`. It runs in the scope of
the layer: what it forks is interrupted, and what it opens is closed, when the layer is.

```ts {6-19}
import { Effect, Ref } from "effect";
import { Transport } from "@ethect/core";

/** Says each minute how many requests each transport was sent. */
const reported = Transport.wrap({
  init: ({ chain, transport }) =>
    Effect.gen(function* () {
      const count = yield* Ref.make(0);
      yield* Effect.forkScoped(
        Ref.getAndSet(count, 0).pipe(
          Effect.flatMap((requests) =>
            Effect.log(`${chain.name} ${transport}: ${requests} requests`),
          ),
          Effect.delay("1 minute"),
          Effect.forever,
        ),
      );
      return count;
    }),
  request: (request, next, { model: count }) =>
    Ref.update(count, (requests) => requests + 1).pipe(Effect.andThen(next(request))),
});
```

The model is typed by what `init` gives, however the effect is written:
`init: ({ chain }) => Effect.map(Ref.make(0), (count) => ({ count, id: chain.id }))` gives
`request` a `model` of `{ count, id }`.

### Answer without the node

`request` answers by itself when it does not call `next`.

```ts {6-16}
import { Effect, Ref } from "effect";
import { Transport } from "@ethect/core";

/** Asks each node its chain once, and answers from memory after that. */
const cachedChainId = Transport.wrap({
  init: () => Ref.make<unknown>(undefined),
  request: (request, next, { model: id }) =>
    request.method !== "eth_chainId"
      ? next(request)
      : Ref.get(id).pipe(
          Effect.flatMap((known) =>
            known !== undefined
              ? Effect.succeed(known)
              : next(request).pipe(Effect.tap((answer) => Ref.set(id, answer))),
          ),
        ),
});
```

What it answers is the `result` of the JSON-RPC response, as a node sends it: methods decode
it after. See [the contract of a transport](/guides/custom-transports#the-contract).

### Send it as another call

`next` takes the request to send: the one it was given, or another.

```ts {5-9}
import { Transport } from "@ethect/core";

/** Transactions go to the private pool of the node. */
const privately = Transport.wrap({
  request: (request, next) =>
    request.method === "eth_sendRawTransaction" && Array.isArray(request.params)
      ? next({ method: "eth_sendPrivateTransaction", params: [{ tx: request.params[0] }] })
      : next(request),
});
```

To send a request to another node, use [`Transport.custom`](/reference/transport/fallback#custom):
a wrap has one transport under it.

### Subscriptions

A wrap is around the requests a subscription makes, on the transports of the library:
`eth_subscribe` when the node is asked to take it, and `eth_unsubscribe` when its stream ends.

```ts {5-10}
import { Effect } from "effect";
import { Transport } from "@ethect/core";

/** Logs each subscription a node is asked for. */
const subscribing = Transport.wrap({
  request: (request, next, { chain }) =>
    request.method === "eth_subscribe" && Array.isArray(request.params)
      ? Effect.log(`${chain.name} ${String(request.params[0])}`).pipe(Effect.andThen(next(request)))
      : next(request),
});
```

What the node then pushes is not a request. To read or change the items of a subscription, or
to know each time a node takes it, use
[`Transport.wrapSubscriptions`](/reference/transport/wrap-subscriptions). The two compose:
`base.pipe(Transport.webSocket(url), watched, logged)`.

### Use a service

What `init` and `request` need is needed by the layer of the chain.

```ts {11-14,16-17}
import { Context, Effect, Layer } from "effect";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

class Audit extends Context.Service<
  Audit,
  { readonly note: (line: string) => Effect.Effect<void> }
>()("app/Audit") {}

/** Writes each method down before it is sent. */
const audited = Transport.wrap({
  request: (request, next) =>
    Audit.use((audit) => audit.note(request.method)).pipe(Effect.andThen(next(request))),
});

const Base = Transport.layer(base.pipe(Transport.http("https://base.example"), audited));
// Layer<Transport, Transport.UnknownChain, HttpClient | Audit>

declare const AuditLive: Layer.Layer<Audit>;
const Provided = Base.pipe(Layer.provide(AuditLive));
```

The service is taken when the layer is built. Whoever sends a request does not provide it.

### Every chain of an app

A wrap is a function of a chain: `map` puts it around every chain of a list.

```ts {6-7,9}
import { Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";

declare const logged: Transport.Wrap;

// a chain alone, and a chain with its transport
const chains = [mainnet, base.pipe(Transport.webSocket("wss://base.example"))];

const Chains = Transport.chains(chains.map(logged));
// Layer<Transport.Chains, never, HttpClient | WebSocketConstructor>
```

The list says what each of its transports needs, in a variable and after `map`: see
[a list in a variable](/reference/transport/chains#a-list-in-a-variable).

## Returns

`Transport.Wrap<R>`

A function of a chain that gives the chain with its transport wrapped:
`<C extends Chain.Chain | Transport.Connected>(chain: C) => Transport.Connected<Transport.Needs<C> | R, Transport.Provides<C>>`.

- It needs what the transport it wraps needs, and `R`: what `init` and `request` need. The
  scope of the layer is given to `init`, and is not in `R`.
- It provides what the transport it wraps provides: `Transport`, and `Subscriptions` when that
  one pushes.
- It is no [`Transport.Connector`](/reference/transport#types): a wrap takes a chain alone or
  a chain with its transport, and says nothing of how a node is reached. As a member of
  several transports as one, it is written [with its transport](#where-a-wrap-goes).

## Parameters

One object.

### init (optional)

- **Type:** `(where: { chain: Chain.Any, transport: string }) => Effect<Model, never, R | Scope>`
- **Default:** none: `model` is `undefined`

Makes what the wrap remembers. It is called once for each transport, when its layer is built,
and told which one: `chain`, and `transport`, the [name](#self) of the transport that is
wrapped. The effect runs in the scope of that layer.

It cannot fail: say first what happens when it does, with `Effect.orDie` or `Effect.catch`.

:::Note{title="Write `init` before `request`"}
TypeScript reads the fields in the order they are written. An `init` that names its argument,
`init: ({ chain }) => …`, written after `request`, is read too late: `model` is `undefined`
in `request`, and the line does not compile. An `init` that takes no argument is read in
either place.
:::

### request

- **Type:** `(request: Transport.Request, next: (request: Transport.Request) => Effect<unknown, Transport.Error>, self: Transport.Self<Model>) => Effect<unknown, Transport.Error, R>`

Called for each request of the transport. `request` is `{ method, params }`, as it goes.
`next` sends a request to the transport that is wrapped, and `self` is
[`{ chain, transport, model }`](#self).

It fails as a transport fails, with an `RpcError` or a `TransportError`: a failure of another
type does not compile.

## Self

- **Type:** `Transport.Self<Model>`

What `request` is told, as its third argument. The `subscribe` of a
[`Transport.wrapSubscriptions`](/reference/transport/wrap-subscriptions) is told the same.

| Field | Type | Holds |
| --- | --- | --- |
| `chain` | [`Chain.Any`](/reference/chain#any) | the chain the transport is for |
| `transport` | `string` | the name of the transport that is wrapped, and never its URL: the host of the URL, `<redacted>` for a secret one, `ipc`, `eip1193`, `custom` for a layer of your own, `fallback(a.example, b.example)` for a merged one |
| `model` | `Model` | what `init` made for this transport. `undefined` without an `init` |

## Behavior

- **A wrap is the transport of its chain.** [What the chain sets](/reference/transport/layer#what-the-chain-sets)
  applies through it: where Multicall3 is, how often blocks come, and its id, which is not
  asked again.
- **It is given every request.** The `eth_chainId` of the layer, each
  [merged read](/reference/call/batching) as the one `eth_call` it becomes, and each call of a
  JSON-RPC [batch](/rpc/guides/batching) on its own: the batch is made below, in the HTTP
  transport.
- **It asks nothing of its own.** The layer of the chain, or the merged transport it is a
  member of, checks the chain of the node through the wrap.
- **The last wrap written is asked first.** In `chain.pipe(Transport.http(url), a, b)` a
  request goes to `b`, then to `a`, then to the node.
- **The model is of one transport.** It is made when the layer of that transport is built, and
  made again when the layer is built again. See [Provide it once](/guides/transports#provide-it-once).
- **A request keeps what is its caller's.** The span, the logger and the clock of whoever
  sends it apply inside `request`. What the wrap needs comes from where the layer was built.
- **It keeps the name of its transport.** A wrapped member shows under the same `name`, and
  failures name it the same way.
- **`eth_subscribe` and `eth_unsubscribe` go through `request`.** For the transports of the
  library, and for one made with [`Transport.subscriptionsOver`](/reference/transport/subscriptions-over).
  A `Subscriptions` written by hand sends what it sends: only a
  [`Transport.wrapSubscriptions`](/reference/transport/wrap-subscriptions) is around it.
- **What a transport pushes goes by.** The layer provides `Subscriptions` when the transport
  that is wrapped does, and the items are those of that transport.
- **A secret URL stays secret.** `transport` is `<redacted>`, and the failures `request` sees
  are already [written without the URL](/reference/transport/http#url).
- **As a member, it comes with its transport.** `flow(Transport.http(url), logged)` is a
  member. A wrap alone in the list of a merged transport does not compile: it is no
  `Transport.Connector`, and the error is on that entry of the list.
- **A program that names no wrap ships none.** One wrap around `Transport.http` adds 1.1 kB
  to a minified bundle, 0.4 kB gzipped, and nothing of streams. Around a `Transport.fallback`
  it adds 0.5 kB.

## Errors

A wrap adds no failure of its own.

| Error | When |
| --- | --- |
| a `Transport.Error` | what `request` fails with: the failure of the node, or one it made |
| `TransportUnknownChain`, from the layer | the node is on another chain, or the chain was given no transport and has no public URL: as [without the wrap](/reference/transport/layer#errors) |

## Under the hood

::Trace

:::::Requests
::::Phase{when="the layer is built"}
::Request{to="program" note="the transport that is wrapped is built, then `init` is called with `{ chain, transport }`, once"}
::Request{to="program" label="`request`" method="eth_chainId" note="the check of `Transport.layer`, given to `request` like any other"}
:::Case{when="`request` sends it on"}
::Request{to="node" method="eth_chainId"}
:::
::::
::::Phase{when="a request"}
::Request{to="program" label="`request`" note="called with the request, `next` and `{ chain, transport, model }`"}
:::Case{when="it calls `next`"}
::Request{to="node" note="the request `next` was given"}
:::
::Case{when="it answers by itself" note="the node is not asked"}
::::
:::Phase{when="a subscription, on a transport that pushes"}
::Request{to="program" label="`request`" method="eth_subscribe" note="when the subscription is made, and again on each connection that replaces the first"}
::Request{to="node" method="eth_subscribe" note="what it pushes after that is not given to `request`"}
::Request{to="node" method="eth_unsubscribe" note="through `request` too, when the stream ends"}
:::
:::Phase{when="the layer is closed"}
::Request{to="program" note="what `init` forked is interrupted, then the transport that is wrapped is closed"}
:::
:::::
