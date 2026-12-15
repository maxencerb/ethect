---
title: Transports (Transport)
description: A transport carries JSON-RPC calls to a node or a wallet. It is said for a chain, and the layer of that chain provides the Transport service, and the Subscriptions service when its connection can push.
---

A transport carries JSON-RPC calls to a node or a wallet. It is said for a chain:
`base.pipe(Transport.http(url))` is Base, reached at that URL. The layer of that chain provides
the `Transport` service, and the `Subscriptions` service when its connection can push.

```ts {8-10}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

const Base = Transport.layer(base.pipe(Transport.http("https://base.example"))).pipe(
  Layer.provide(FetchHttpClient.layer),
);

const chainId = await Eth.chainId().pipe(Effect.provide(Base), Effect.runPromise);
```

## Transports

Each one is the way to reach a node, for a chain to come: a chain is piped into it. Alone it
is no layer.

| Constructor | Provides | Needs from the platform | Connects to |
| --- | --- | --- | --- |
| [`Transport.http(url, options?)`](/reference/transport/http) | `Transport` | an `HttpClient` | a node over HTTP |
| [`Transport.webSocket(url, options?)`](/reference/transport/web-socket) | `Transport`, `Subscriptions` | a `WebSocketConstructor` | a node over WebSocket |
| [`Transport.ipc(options?)`](/reference/transport/ipc) | `Transport`, `Subscriptions` | a `Socket` | a node on the same machine |
| [`Transport.eip1193(provider)`](/reference/transport/eip1193) | `Transport`, `Subscriptions` | nothing | a wallet, through its EIP-1193 provider |
| [`Transport.fromLayer(layer)`](/reference/transport/from-layer) | what the layer provides | what the layer needs | a transport of your own, or the mock of a test |

Several of them make one:

| Constructor | A request goes to |
| --- | --- |
| [`Transport.fallback(members, options?)`](/reference/transport/fallback) | the first member, and the next one when it fails |
| [`Transport.weighted(members, options?)`](/reference/transport/fallback#weighted) | a member drawn at random by weight, and the others when it fails |
| [`Transport.custom(members, route)`](/reference/transport/fallback#custom) | where your function sends it |
| [`Transport.isNodeFailure`](/reference/transport/fallback#isnodefailure) | (a predicate) whether a failure is the node's, so that another node may answer: the default of `fallback` and `weighted` |

One goes around another:

| Export | Is |
| --- | --- |
| [`Transport.wrap({ init, request })`](/reference/transport/wrap) | a transport around another one, for its requests: it is given each one, with a model made once for each transport |
| [`Transport.wrapSubscriptions({ init, subscribe })`](/reference/transport/wrap-subscriptions) | the same for what a transport pushes: it is given each subscription, as the stream of the times a node takes it |
| [`Transport.measured`](/reference/transport/measured) | the wrap that records a span and metrics for each request. Nothing is measured without it |
| [`Transport.measuredSubscriptions`](/reference/transport/measured-subscriptions) | the wrap that counts the subscriptions a node takes and the items it pushes. Nothing is counted without it |
| [`Transport.metrics`](/reference/transport/measured#metrics) | the metrics the two update, for a program that reads them itself |

The [Transports guide](/guides/transports) explains how to choose one and where the platform
layers come from.

## The layer of a chain

| Export | Kind | Description |
| --- | --- | --- |
| [`Transport.layer(chain)`](/reference/transport/layer) | layer | The transport of an app on one chain. The node is asked `eth_chainId` when the layer is built, and the chain sets [the defaults of its transport](/reference/transport/layer#what-the-chain-sets). A chain given without a transport is asked over HTTP at its public URL. |
| [`Transport.chains(chains)`](/reference/transport/chains) | layer | Every chain of an app on several, as a list. See [Several chains](#several-chains). |

## Transport

- **Type:** a service with one member, `request(method, params)`

Sends one call and returns its `result` as the node sent it, undecoded. Every
[method](/rpc/method) is written against this service, which is why a definition works
over every transport.

```ts {5-6}
import { Effect } from "effect";
import { Transport } from "@ethect/core";

const version = Effect.gen(function* () {
  const transport = yield* Transport.Transport;
  return yield* transport.request("web3_clientVersion", []);
  // unknown: "anvil/v1.9.0" as the node sent it
});
```

| Member | Type |
| --- | --- |
| `request` | `(method: string, params: Transport.Params) => Effect<unknown, Transport.Error>` |

Call it directly only for a method you have no definition for and do not want to define. A
[definition](/rpc/method/make) is one line and types both directions.

## Subscriptions

- **Type:** a service with two members: `subscribe(params)` and `opened(params)`

Opens an `eth_subscribe` subscription and streams the items the node pushes, undecoded. HTTP
does not provide it, so a program that subscribes does not compile against HTTP alone.

```ts {5-6}
import { Effect, Stream } from "effect";
import { Transport } from "@ethect/core";

const firstHead = Effect.gen(function* () {
  const subscriptions = yield* Transport.Subscriptions;
  return yield* subscriptions.subscribe(["newHeads"]).pipe(Stream.runHead);
});
```

| Member | Type |
| --- | --- |
| `subscribe` | `(params: ReadonlyArray<unknown>) => Stream<unknown, Transport.Error>` |
| [`opened`](#opened) | `(params: ReadonlyArray<unknown>) => Stream<Transport.Opened, Transport.Error>` |

`params` are the params of `eth_subscribe`: the kind, then its own params. The subscription is
cancelled with `eth_unsubscribe` when the stream ends. The typed kinds are under
[`Eth.subscribe`](/rpc/eth/subscribe), and
[`Subscription.make`](/rpc/subscription/make) defines another.

[`Transport.subscriptionsOver(connection)`](/reference/transport/subscriptions-over) builds
this service for a transport of your own.

### opened

The same subscription, said each time the node takes it: when it answers `eth_subscribe` on
the connection that is open, then on each connection that replaces it. Use it when you read
the node besides listening to it.

```ts {8-11}
import { Effect, Stream } from "effect";
import { Transport } from "@ethect/core";

/** What a subscription pushes, with `catchUp` read first each time the node takes it. */
const withCatchUp = <A, E, R>(params: ReadonlyArray<unknown>, catchUp: Effect.Effect<A, E, R>) =>
  Stream.unwrap(
    Effect.map(Transport.Subscriptions, ({ opened }) =>
      opened(params).pipe(
        // the node has the subscription: nothing happens between this read and what it pushes
        Stream.switchMap(({ items }) => Stream.concat(Stream.fromEffect(catchUp), items)),
      ),
    ),
  );
// Stream<unknown, E | Transport.Error, R | Subscriptions>
```

A `Transport.Opened` is the answer of the node, and what follows it.

| Field | Type | Holds |
| --- | --- | --- |
| `id` | `string` | the id the node answered `eth_subscribe` with |
| `items` | `Stream<unknown, Transport.Error>` | the items the node pushes under that id |

- **The read comes after the answer.** A node pushes from the moment it answers. What you read
  when an `Opened` comes, with its `items`, misses nothing: neither what happened while there
  was no connection, nor what happens while the subscription is being made. A read made when
  the stream starts, or when a connection is established, can be followed by something that is
  neither read nor pushed.
- **No item is missed, however late you read them.** The items are listened to from before the
  request is sent. Those pushed while your read is under way wait, and come after it.
- **Some of them you have already read.** What the node pushes between its answer and your
  read is in both: tell an item you have by its hash, or by its place in its block.
- **The items of one end with it.** Read them inside the stream, with `Stream.switchMap`: when
  the next `Opened` comes, or when the stream is no longer run, the subscription is cancelled.
- **`subscribe` is `opened` for whoever does not read**:
  `opened(params).pipe(Stream.switchMap(({ items }) => items))`.

| The transport | `opened` emits |
| --- | --- |
| WebSocket, IPC | each time the node answers `eth_subscribe` on a connection. It fails with the node's error when the node refuses the subscription, and when the transport gives up reconnecting. |
| EIP-1193, or one of your own with a single connection | once. A wallet that relays to a node may answer before its node has the subscription: the answer is the wallet's. |

[`Block.watch`](/reference/block) and [`Ev.subscription`](/reference/ev/source#subscription)
are built on it.

## Several chains

An app on one chain provides `Transport.layer(chain)`. An app on several provides every chain
at once, and each part of the program says which chain it is on.

| Export | Kind | Description |
| --- | --- | --- |
| [`Transport.chains(chains)`](/reference/transport/chains) | layer | Every chain of an app, as a list, each with its node. Each transport is built the first time its chain is used, and kept. |
| [`Transport.on(chain)`](/reference/transport/chains#on) | function | Says which chain an effect or a stream is on, by the chain or by its id: the node of that chain is its `Transport`. |
| [`Transport.chainId`](/reference/transport/chains#chainid) | effect | The chain id of the transport in context. For a transport given for a chain it is the id of that chain, and the node is not asked. For a transport provided without a chain, the node is asked once, with `eth_chainId`, and the answer is kept for as long as the transport lives. |
| [`Transport.Chains`](/reference/transport/chains#returns) | service | What `Transport.chains` provides. It is not a `Transport`: against several chains, a program that does not say its chain does not compile. |
| [`Transport.UnknownChain`](/reference/transport/chains#unknownchain) | error | A chain the program has no node for, or a node that is not on the chain it was given for. It holds the `chainId`. |

## Types

| Type | Is |
| --- | --- |
| `Transport.Error` | what a transport can fail with: `RpcError \| TransportError`. Also a value: the Schema of that type, to declare in the failure of a query or of a command |
| `Transport.Url` | where a node is: a `string`, or a `Redacted<string>` for a URL with a key in it, which is then [never written](/reference/transport/http#url) |
| `Transport.Connector` | a transport before it is told its chain: `(chain: Chain.Any) => Transport.Connected`. What `Transport.http(url)` and the others return, and what a chain is [piped into](/reference/transport/layer#chain) |
| `Transport.Connected` | a chain with its transport: every field of the chain, and `transport`, the layer that reaches its node. A [`Chain.Any`](/reference/chain#any), and no longer a `Chain.Chain` |
| `Transport.Needs`, `Transport.Provides` | what the transport of a chain needs and provides. For a chain given without a transport: an `HttpClient`, and `Transport` |
| `Transport.On` | what `Transport.on` makes of an effect or a stream: it needs `Transport.Chains` in place of `Transport`, and can fail with `Transport.UnknownChain` |
| `Transport.Request` | a request as a merged transport sees it: `{ method, params }` |
| `Transport.Member` | one transport of a merged one, built: its `index`, its `name` and its `request`. What the `route` of [`Transport.custom`](/reference/transport/fallback#custom) is given |
| `Transport.Wrap` | what [`Transport.wrap`](/reference/transport/wrap#returns) and `Transport.wrapSubscriptions` give: a function of a chain, alone or with its transport, that gives the chain with its transport wrapped. `Transport.Wrap<R>` needs `R` beside what its transport needs. It is no `Transport.Connector` |
| `Transport.Self` | what the `request` of a wrap and the `subscribe` of a wrap of subscriptions [are told](/reference/transport/wrap#self): `{ chain, transport, model }` |
| `Transport.When` | whether a failure is worth asking another member: `(error: Transport.Error) => boolean` |
| `Transport.Retrying` | the options of [`Transport.fallback` and `Transport.weighted`](/reference/transport/fallback#options-optional): `when` and `cooldown` |
| `Transport.Params` | the `params` of a request: an array, or an object for the few methods that take them by name |
| `Transport.HttpOptions` | the options of [`Transport.http`](/reference/transport/http#options-optional) |
| `Transport.SocketOptions` | the options of [`Transport.webSocket`](/reference/transport/web-socket#options-optional) and [`Transport.ipc`](/reference/transport/ipc#options-optional) |
| `Transport.Opened` | a subscription as the node holds it on one connection: the `id` it answered `eth_subscribe` with, and the `items` it pushes under it. What [`opened`](#opened) emits. |
| `Transport.PushConnection` | what [`Transport.subscriptionsOver`](/reference/transport/subscriptions-over#connection) takes: `request`, `items`, `scope`, and `connections` and `isLive` for a transport that reconnects |
| `Transport.PushedItem` | an item a node pushed, under the id of its subscription: `{ subscription, result }` |

## Behavior

- **Plain JSON-RPC 2.0.** A request is `jsonrpc`, `id`, `method` and `params`, and nothing
  else.
- **A transport alone is no layer.** `Transport.http(url)` does not say its chain: it does not
  compile where a layer is wanted. Pipe a chain into it, and give the chain to
  `Transport.layer` or `Transport.chains`.
- **A layer is built where it is provided.** Each `Effect.provide(transport)` that reaches
  `Effect.runPromise` builds a transport of its own: a new HTTP batcher, or a new socket
  connection. Provide it once, around the whole program. See
  [Transports](/guides/transports#provide-it-once).
- **A transport is scoped.** A socket transport closes its connection when the scope that
  built its layer closes, which is when the program it was provided to ends.
- **No timeout.** No transport gives up on a slow call. Use `Effect.timeout` on the call.
- **No retry.** A failed call is not sent again to the same node. Use `Effect.retry` on the
  calls that are safe to repeat, and [`Transport.fallback`](/reference/transport/fallback) to
  ask another node.

[Custom transports](/guides/custom-transports) shows how to write a layer that provides these
services, and [`Transport.fromLayer`](/reference/transport/from-layer) gives it to a chain.
