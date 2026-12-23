---
title: Transport.fallback
description: Several transports for one chain, as one. fallback asks the next when one fails, weighted shares the requests between them, and custom sends each request where a function says.
---

Several transports for one chain, as one. There are three ways to merge them:

| | A request goes to | When it fails |
| --- | --- | --- |
| [`Transport.fallback(members, options?)`](#usage) | the first member | the next one is asked |
| [`Transport.weighted(members, options?)`](#weighted) | a member drawn at random, by weight | the others are asked, in order |
| [`Transport.custom(members, route)`](#custom) | where your function sends it | nothing is done for you |

Each one is a transport like [`Transport.http`](/reference/transport/http): a chain is piped
into it, and it can be a member of another one.

## Usage

```ts {7-12}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Call, Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

// Your node first, and the public URL when it fails.
const Base = Transport.layer(
  base.pipe(
    Transport.fallback([
      Transport.http("https://base.example"),
      Transport.http("https://mainnet.base.org"),
    ]),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));

const block = await Call.read(Call.blockNumber).pipe(
  Effect.provide(Base),
  Effect.runPromise,
);
```

The program does not change: it reads a `Transport`, and does not know there are two nodes.

### Choose what moves on

`when` says whether a failure is the node's, so that another node may answer. The default is
[`Transport.isNodeFailure`](#isnodefailure). Widen it for what your nodes do:

```ts {7-11}
import { Transport } from "@ethect/core";

declare const main: string;
declare const backup: string;

const either = Transport.fallback([Transport.http(main), Transport.http(backup)], {
  when: (error) =>
    Transport.isNodeFailure(error) ||
    // Geth answers "header not found" with -32000 when it is behind: another node has the block
    (error._tag === "RpcError" &&
      error.reason._tag === "InvalidInput" &&
      error.message.includes("header not found")),
});
```

### Change the cooldown

A member that failed is asked after the others for 30 seconds. `cooldown` changes how long,
and `0` turns it off: every request starts with the first member.

```ts {6}
import { Transport } from "@ethect/core";

declare const main: string;
declare const backup: string;

const either = Transport.fallback([Transport.http(main), Transport.http(backup)], {
  cooldown: "2 minutes",
});
```

## weighted

Each member comes with its weight. A request goes to a member drawn at random: one of weight
3 is asked three times as often as one of weight 1.

```ts {7-12}
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

declare const main: string;
declare const backup: string;

const shared = Transport.weighted(
  [
    [Transport.http(main), 3],
    [Transport.http(backup), 1],
  ],
  { cooldown: "1 minute" },
);

const Mainnet = Transport.layer(mainnet.pipe(shared));
```

When the member drawn fails, the others are asked in the order of the list. The options are
those of `fallback`: [`when` and `cooldown`](#options-optional).

- **A weight is next to its transport.** Adding a member does not shift the weights of the
  others.
- **A member that cools down is not drawn.** Its share goes to the others until it is back.
- **A weight of zero is never drawn.** Such a member is only asked when another one failed.
- **The draw reads Effect's `Random`.** Provide a seed, with `Random.withSeed`, to make it the
  same on every run.

## custom

Each request goes where `route` sends it. The members come built, in the order of the list.

```ts {8-15}
import { Transport } from "@ethect/core";
import { optimism } from "@ethect/core/chains";

declare const node: string;

// Transactions go to a private RPC, and everything else to your node.
const Optimism = Transport.layer(
  optimism.pipe(
    Transport.custom(
      [Transport.http(node), Transport.http("https://protect.example")],
      (request, [mine, protect]) =>
        request.method === "eth_sendRawTransaction"
          ? protect.request(request)
          : mine.request(request),
    ),
  ),
);
```

A `Transport.Request` is the request as it goes: `{ method, params }`. A `Transport.Member`
is one transport of the list:

| Field | Type | Holds |
| --- | --- | --- |
| `index` | `number` | its place in the list |
| `name` | `string` | what it is: the host of its URL, `<redacted>` for a secret URL, `ipc`, `eip1193`, or `custom` for a layer of your own. A merged member is `fallback(a.example, b.example)` |
| `request` | `(request: Transport.Request) => Effect<unknown, Transport.Error>` | sends a request to that member alone |

Nothing is done for `route`: no member is asked a second time, and none cools down. It is
what `fallback` and `weighted` are written with, so anything they do can be written here.

```ts {8-9}
import { Effect } from "effect";
import { Transport } from "@ethect/core";

declare const one: string;
declare const other: string;

// Both nodes at once: the first answer wins, and the other request is interrupted.
const fastest = Transport.custom([Transport.http(one), Transport.http(other)], (request, members) =>
  Effect.raceAll(members.map((member) => member.request(request))),
);
```

## One in another

A merged transport is a member like any other.

```ts {8-14}
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

declare const main: string;
declare const backup: string;

// Two paid nodes share the requests, and the public URL answers when both fail.
const Base = Transport.layer(
  base.pipe(
    Transport.fallback([
      Transport.weighted([
        [Transport.http(main), 1],
        [Transport.http(backup), 1],
      ]),
      Transport.http("https://mainnet.base.org"),
    ]),
  ),
);
```

The inner one fails with its last failure once each of its members failed, and the outer one
moves on from that.

## Subscriptions

A merged transport can push when one of its members can. A subscription is held by one member
at a time, whatever the strategy:

```ts {8-11}
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

// Requests over HTTP, and blocks and events pushed over the WebSocket.
const Mainnet = Transport.layer(
  mainnet.pipe(
    Transport.fallback([
      Transport.http("https://rpc.example.com"),
      Transport.webSocket("wss://rpc.example.com/ws"),
    ]),
  ),
).pipe(Layer.provide([FetchHttpClient.layer, Socket.layerWebSocketConstructorGlobal]));
// Layer<Transport | Subscriptions, Transport.UnknownChain>
```

| When | The subscription is held by |
| --- | --- |
| it starts | the first member that can push and has a connection |
| the connection of that member is lost, and none replaces it at once | the next member that can push, and round to the first |
| the node of that member cannot serve it, as `isNodeFailure` says | the next one, and that member is not asked again for this subscription |
| no member has a connection | the first that gets one |
| an earlier member comes back | the member that holds it, while it is well |

[`Block.watch`](/reference/block) and [`Ev.watch`](/reference/ev/watch) read what they
missed each time the subscription is taken again: nothing is lost when it moves.

## Returns

`Transport.Connector<R, Provided>`

A function from a chain to that chain with its transport, like `Transport.http(url)`. It
needs what its members need. It provides `Transport`, and `Subscriptions` when one member
does.

## Parameters

### members

- **Type:** `ReadonlyArray<Transport.Connector>`
- **`weighted`:** `ReadonlyArray<readonly [Transport.Connector, weight: number]>`

The transports, in order: [`Transport.http`](/reference/transport/http),
[`Transport.webSocket`](/reference/transport/web-socket),
[`Transport.ipc`](/reference/transport/ipc),
[`Transport.eip1193`](/reference/transport/eip1193), a layer of your own through
[`Transport.fromLayer`](/reference/transport/from-layer), or another merged transport. Each
is for the chain the whole is piped into. A [wrap](/reference/transport/wrap#where-a-wrap-goes)
goes around one member with `flow`: `flow(Transport.http(url), Transport.measured)`. Alone in
the list it does not compile, since a wrap says nothing of how a node is reached.

### options (optional)

- **Type:** `Transport.Retrying`

The options of `fallback` and `weighted`. `custom` takes none.

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `when` | `Transport.When`: `(error: Transport.Error) => boolean` | [`Transport.isNodeFailure`](#isnodefailure) | Whether a failure moves on to the next member. |
| `cooldown` | a `Duration` input | `"30 seconds"` | How long a member that failed is asked after the others. `0` turns it off. |

### route

- **Type:** `(request: Transport.Request, members: [Transport.Member, …]) => Effect<unknown, Transport.Error>`

The third argument of `custom`: where a request goes. `members` is a tuple, one
`Transport.Member` for each transport of the list, so `[mine, protect]` are both there.

## isNodeFailure

- **Type:** `Transport.When`

Whether a failure is the node's, and not the answer to the call.

| The failure | Moves on |
| --- | --- |
| `TransportError`: `Unreachable`, `ConnectionLost`, `HttpStatus`, `MalformedResponse` | yes: the node was not reached, or did not answer in JSON-RPC |
| `RpcError`: `MethodNotFound`, `MethodNotSupported`, `LimitExceeded`, `ResourceUnavailable`, `InternalError`, `ExecutionTimeout` | yes: the node cannot serve the call, and another may |
| `RpcError`: `ExecutionReverted`, `InvalidParams`, `InvalidInput`, `TransactionRejected` | no: another node gives the same answer |
| `RpcError`: any other reason, the codes of wallets included | no |
| `TransportError`: `Unserializable` | no: nothing was sent, and nothing can be |

`InvalidInput` is the code `-32000`. Geth uses it for "header not found", where another node
may have the block, and for "nonce too low", where none will help: it does not move on by
default. [Widen `when`](#choose-what-moves-on) for the first.

## Behavior

- **Every member is built with the merged transport**, and closed with it. A socket member
  connects when the layer is built, whether a request goes to it or not.
- **A member is asked which chain it is on before its first request.** One `eth_chainId`,
  once. A backup on another chain shows when it is first needed, and not when the app starts.
- **A member on another chain serves nothing.** Its requests fail, and no other member is
  asked: it is a mistake in the list, and no failure of a node. See [Errors](#errors).
- **A member that cannot say its chain is used.** A relay that answers `eth_chainId` with an
  error is not contradicted. A member that was not reached is asked again the next time.
- **A member that failed cools down.** For `cooldown`, it is asked after the members that did
  not fail. It is still asked when no other answers, and an answer ends its cooldown.
- **When every member failed, the result is the last failure.**
- **A transaction is safe to send again.** `eth_sendRawTransaction` carries signed bytes: the
  next node gets the same transaction, with the same hash.
- **Batching stays where it is.** Reads are [merged into multicalls](/reference/call/batching)
  above the merged transport, and a JSON-RPC [batch](/rpc/guides/batching) is made inside
  each HTTP member.
- **What is learned of the node is learned of the whole.** Whether a node takes a state
  override is remembered once for the merged transport, and not per member. Give it nodes of
  the same kind: with one that takes overrides and one that does not, reads stay correct and
  cost more requests.
- **What is remembered lives with the layer.** Cooldowns and chain checks start over when the
  layer is built again.
- **No ranking by latency.** No member is pinged, and the order is the one you wrote.

## Errors

| Error | When |
| --- | --- |
| the last failure, a `Transport.Error` | every member failed, or `when` said that the failure is the answer |
| `TransportUnknownChain`, from the layer | the member the first request goes to is on another chain: [`Transport.layer`](/reference/transport/layer#errors) finds it when it is built |
| `TransportError`, reason `Unreachable`, whose `cause` is a `TransportUnknownChain` | a member used later is on another chain. The message names the member: `The transport backup.example given for chain 8453 is on chain 1` |

A request has one failure type, `Transport.Error`. A member found on another chain in the
middle of a program is therefore a `TransportError`, with the `TransportUnknownChain` as its
`cause`.

## Under the hood

::Trace

Each member is asked through its own `Transport`.

:::::Requests
:::Phase{when="the layer is built"}
::Request{to="program" note="every member is built: a socket connects"}
::Request{to="other" label="the member the strategy picks" method="eth_chainId" note="the check of `Transport.layer`, sent as any request"}
:::
:::Phase{when="the first request that goes to a member"}
::Request{to="other" label="that member" method="eth_chainId" note="once, before the request"}
::Case{when="the id of the chain" note="the request is sent"}
::Case{when="another id" fails="`TransportError`, with a `TransportUnknownChain` as its cause"}
::Case{when="an error of the node" note="it cannot say its chain: the request is sent"}
::Case{when="no answer" note="the member failed. It is asked `eth_chainId` again the next time"}
:::
::::Phase{when="`Transport.fallback`: a request"}
::Request{to="other" label="the first member that is not cooling down" note="the request"}
::Case{when="it answers, or `when` says that the failure is the answer" note="that is the result"}
:::Case{when="it fails, and `when` says so"}
::Request{to="program" note="the member cools down"}
::Request{to="other" label="the next member" note="the same request. Those cooling down are asked last. After the last one, the last failure"}
:::
::::
:::Phase{when="`Transport.weighted`: a request"}
::Request{to="program" note="one member is drawn by weight, among those not cooling down"}
::Request{to="other" label="that member" note="the request, then as `fallback`: the others in the order of the list"}
:::
:::Phase{when="`Transport.custom`: a request"}
::Request{to="program" note="`route(request, members)` is called, and its result is the result"}
:::
::::Phase{when="a subscription"}
::Request{to="other" label="the first member that pushes" method="eth_subscribe"}
:::Case{when="its connection is lost, or its node cannot serve it"}
::Request{to="other" label="the next member that pushes" method="eth_subscribe"}
:::
::::
:::::
