---
title: Custom transports
description: A transport is a Layer that provides one function, request. Write one from scratch or around another one, and give it to a chain like Transport.http.
---

A transport is a `Layer` that provides the [`Transport`](/reference/transport#transport)
service, which is one function: `request(method, params)`. Anything that can answer that
function is a transport.

```ts {6-13}
import { Effect, Layer } from "effect";
import { RpcError, Transport } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

/** Answers from a table, without a network. */
const Canned = Layer.succeed(Transport.Transport)({
  request: (method) =>
    method === "eth_chainId"
      ? Effect.succeed("0x1")
      : Effect.fail(
          RpcError.fromWire({ code: -32601, message: `Method ${method} not found` }),
        ),
});

const chainId = Eth.chainId().pipe(Effect.provide(Canned)); // 1
```

The library has the usual ones: a [fallback](/reference/transport/fallback) to a second node,
requests shared between several, and each request sent where a function says. Write a
transport for what they do not do.

## The contract

`request` receives the wire name and the encoded params, and returns the `result` of the
JSON-RPC response as the node sent it. Methods encode before and decode after: a transport
never sees a `bigint`.

| `request` must | How |
| --- | --- |
| return the raw `result` | `Effect.succeed(result)` |
| fail with the node's error | `Effect.fail(RpcError.fromWire({ code, message, data }))` |
| fail when no answer came back | `Effect.fail(new TransportError.TransportError({ reason, message }))` |
| never throw | wrap what can throw in `Effect.try` or `Effect.tryPromise` |

`RpcError.fromWire` classifies the error into a [reason](/reference/errors/rpc-error#reasons),
so `Effect.catchReason` works over your transport as over the built-in ones.

## Give it to a chain

A layer provided as it is knows nothing of its chain. [`Transport.fromLayer`](/reference/transport/from-layer)
makes of it what `Transport.http(url)` is: a transport a chain is piped into.

```ts {11}
import { Effect, Layer } from "effect";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

declare const Canned: Layer.Layer<Transport.Transport>;

const Mainnet = Transport.layer(mainnet.pipe(Transport.fromLayer(Canned)));
// asked `eth_chainId` once, and refused if it is not on chain 1

const chainId = Eth.chainId().pipe(Effect.provide(Mainnet));
```

| Provided | As it is | Through a chain |
| --- | --- | --- |
| which chain it is on | asked, the first time it is needed | checked once, and known from then on |
| [what the chain sets](/reference/transport/layer#what-the-chain-sets) | found out by asking | read from the chain |
| in [`Transport.chains`](/reference/transport/chains), or as a member of [`Transport.fallback`](/reference/transport/fallback) | no | yes |

## Wrap a transport

Most custom transports add something to an existing one. That is a
[`Transport.wrap`](/reference/transport/wrap): it is given each request of the transport it
is around, and `next` to send it on.

```ts {7-13,16}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";

/** Logs every call of the transport it is around. */
const logged = Transport.wrap({
  request: (request, next) =>
    next(request).pipe(
      Effect.tap(() => Effect.log(`${request.method} ok`)),
      Effect.tapError((error) => Effect.log(`${request.method} failed: ${error._tag}`)),
    ),
});

const LoggedHttp = Transport.layer(
  anvil.pipe(Transport.http("http://127.0.0.1:8545"), logged),
).pipe(Layer.provide(FetchHttpClient.layer));
```

A wrap pipes after any transport. With a [model](/reference/transport/wrap#keep-a-model) of
its own it is a rate limit, or a cache for results that never change. It can
[answer by itself](/reference/transport/wrap#answer-without-the-node), and send
[another call](/reference/transport/wrap#send-it-as-another-call).
[`Transport.measured`](/reference/transport/measured) is the wrap that records spans and
metrics.

```ts {5-8}
import { Semaphore } from "effect";
import { Transport } from "@ethect/core";

/** At most 8 requests under way to each node. */
const limited = Transport.wrap({
  init: () => Semaphore.make(8),
  request: (request, next, { model: permits }) => permits.withPermits(1)(next(request)),
});
```

`init` runs once for each transport, when its layer is built, and what it makes is the
`model` of `request`.

What a transport pushes has a wrap of its own,
[`Transport.wrapSubscriptions`](/reference/transport/wrap-subscriptions): it is given each
subscription, as the stream of the times a node takes it.

```ts {5-11}
import { Effect, Stream } from "effect";
import { Transport } from "@ethect/core";

/** Logs each time a node takes a subscription. */
const watched = Transport.wrapSubscriptions({
  subscribe: (params, next, { chain }) =>
    next(params).pipe(
      Stream.tap((opened) =>
        Effect.log(`${chain.name} subscribed ${String(params[0])} as ${opened.id}`),
      ),
    ),
});
```

| To wrap | Use | It is given |
| --- | --- | --- |
| requests | [`Transport.wrap`](/reference/transport/wrap) | each request, `eth_subscribe` and `eth_unsubscribe` among them |
| what is pushed | [`Transport.wrapSubscriptions`](/reference/transport/wrap-subscriptions) | each subscription, and its items |

They are two functions so that a program that wraps requests over HTTP ships nothing of
streams. Both go on one chain: `chain.pipe(Transport.webSocket(url), limited, watched)`.

:::Note{title="A layer written around the layer of a chain"}
A layer of your own put around `Transport.layer(chain)`, after the chain, also works. It is
another transport, though, and nothing was said of its chain: it asks `eth_chainId` by itself,
and finds out where Multicall3 is by asking. A wrap is the transport of its chain.
:::

## Fall back to a second endpoint

This one is in the library: [`Transport.fallback`](/reference/transport/fallback).

```ts {6-13}
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const Resilient = Transport.layer(
  mainnet.pipe(
    Transport.fallback([
      Transport.http("https://rpc.example.com"),
      Transport.http("https://rpc.example.org"),
    ]),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));
```

Only a failure of the node moves on to the second one. A revert is an answer: the second node
would say the same. The members are any transport, yours included, and a wrap goes around one
of them with `flow`: `Transport.fallback([flow(Transport.http(a), logged), Transport.http(b)])`.

## Send each request where you say

[`Transport.custom`](/reference/transport/fallback#custom) gives your function the request
and the members, built. It is what `fallback` is written with, so it is where a rule of your
own goes.

```ts {9-18}
import { Effect } from "effect";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

declare const node: string;
declare const backup: string;

// Reads fall back. A call that sends goes to one node, and is never sent a second time.
const Mainnet = mainnet.pipe(
  Transport.custom(
    [Transport.http(node), Transport.http(backup)],
    (request, [mine, other]) =>
      request.method === "eth_sendTransaction"
        ? mine.request(request)
        : mine
            .request(request)
            .pipe(Effect.catchIf(Transport.isNodeFailure, () => other.request(request))),
  ),
);
```

:::Caution{title="A fallback can send twice"}
After a failure other than `Unreachable`, the first node may have executed the call.
`eth_sendRawTransaction` carries signed bytes: the second node gets the same transaction, with
the same hash. `eth_sendTransaction` is signed by whoever receives it, and a second node would
make a second transaction: keep it on one member, as above.
:::

## Serve subscriptions

A transport that can push also provides
[`Subscriptions`](/reference/transport#subscriptions): one function, `subscribe(params)`, that
returns a `Stream` of raw items. `params` are those of `eth_subscribe`, the kind first.

### Over a connection that pushes

[`Transport.subscriptionsOver`](/reference/transport/subscriptions-over) builds the service
from three things: a way to send calls, the items the connection pushes, and a scope.

This transport runs over anything that carries JSON messages both ways, such as a
`MessagePort` or a tunnel.

```ts {17-18,29-30,56-61}
import { Context, Deferred, Effect, Exit, Layer, PubSub } from "effect";
import { RpcError, Transport, TransportError } from "@ethect/core";

/** Carries JSON messages both ways. */
interface Channel {
  readonly send: (message: unknown) => void;
  /** Calls `listener` with each message received. Returns how to stop. */
  readonly listen: (listener: (message: any) => void) => () => void;
}

type Call = Deferred.Deferred<unknown, Transport.Error>;

/** A transport over a channel that can push. */
const overChannel = (channel: Channel) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const items = yield* PubSub.unbounded<Transport.PushedItem>();
      const pending = new Map<unknown, Call>();
      let nextId = 0;

      // An answer completes the call with its id. A notification is an item.
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          channel.listen((message) => {
            const call = pending.get(message.id);
            if (call !== undefined) {
              Deferred.doneUnsafe(call, outcomeOf(message));
            } else if (message.method === "eth_subscription") {
              PubSub.publishUnsafe(items, message.params);
            }
          }),
        ),
        (stop) => Effect.sync(stop),
      );

      const request = (method: string, params: Transport.Params) =>
        Effect.suspend(() => {
          const id = nextId++;
          const call: Call = Deferred.makeUnsafe();
          pending.set(id, call);
          return Effect.try({
            try: () => channel.send({ jsonrpc: "2.0", id, method, params }),
            catch: (cause) =>
              new TransportError.TransportError({
                reason: { _tag: "Unserializable" },
                message: "The channel refused the message",
                cause,
              }),
          }).pipe(
            Effect.andThen(Deferred.await(call)),
            Effect.ensuring(Effect.sync(() => pending.delete(id))),
          );
        });

      return Context.make(Transport.Transport, { request }).pipe(
        Context.add(
          Transport.Subscriptions,
          Transport.subscriptionsOver({ request, items, scope }),
        ),
      );
    }),
  );

const outcomeOf = (message: any): Exit.Exit<unknown, Transport.Error> =>
  "error" in message
    ? Exit.fail(RpcError.fromWire(message.error))
    : Exit.succeed(message.result);
```

`Eth.subscribe.newHeads()` now runs over `overChannel(channel)`, like every other
subscription kind. `Transport.fromLayer(overChannel(channel))` gives it to a chain, as a
transport that pushes.

| You write | `subscriptionsOver` does |
| --- | --- |
| `request`: send a call, match its answer by id | sends `eth_subscribe`, and `eth_unsubscribe` when a stream ends |
| `items`: publish every notification you receive | gives each stream the items of its own subscription id |
| `scope`: the scope of your layer | runs there the `eth_unsubscribe` that outlives a stream |

A transport that reconnects also passes `connections` and `isLive`, and its subscriptions are
issued again on each new connection. See
[`Transport.subscriptionsOver`](/reference/transport/subscriptions-over#a-connection-that-is-replaced).

### By polling

A transport that cannot push can still provide the service. This layer gives
`Eth.subscribe.newHeads()` to HTTP by polling the block number.

```ts {7-33}
import { Effect, Layer, Schedule, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { RpcError, Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";

/** `newHeads` for a transport that cannot push: polls the block number. */
const PolledHeads = Layer.effect(Transport.Subscriptions)(
  Effect.map(Transport.Transport, (transport) => {
    const heads = Stream.fromEffectSchedule(
      transport.request("eth_blockNumber", []),
      Schedule.spaced("2 seconds"),
    ).pipe(
      Stream.changes,
      Stream.drop(1), // the block that was already there
      Stream.mapEffect((number) => transport.request("eth_getBlockByNumber", [number, false])),
    );
    /** One kind is served. Any other is refused, as a node refuses a kind it does not have. */
    const served = <A>(
      [kind]: ReadonlyArray<unknown>,
      stream: Stream.Stream<A, Transport.Error>,
    ): Stream.Stream<A, Transport.Error> =>
      kind === "newHeads"
        ? stream
        : Stream.fail(RpcError.fromWire({ code: -32601, message: `Cannot poll ${String(kind)}` }));
    return {
      subscribe: (params) => served(params, heads),
      // no node takes anything here: a subscription is in place as soon as it is asked for
      opened: (params) => served(params, Stream.make({ id: "polled", items: heads })),
    };
  }),
);

const Http = Transport.layer(anvil).pipe(
  Layer.provide(FetchHttpClient.layer),
);

// Provides `Transport` and `Subscriptions`: programs that subscribe now run over HTTP.
const HttpWithHeads = Layer.provideMerge(PolledHeads, Http);
```

A `Subscriptions` you write by hand has two members.

| Member | What to write |
| --- | --- |
| `subscribe` | the items, as a stream |
| [`opened`](/reference/transport#opened) | one `{ id, items }` each time the subscription is in place. Where a node answers `eth_subscribe`, emit it when it has answered, and again on each connection. Where nothing is taken by a node, as here, emit it once, at once. |

`Block.watch` and `Ev.watch` read `opened`: they read the node when it emits, then take its
`items`. [`Transport.subscriptionsOver`](/reference/transport/subscriptions-over) writes both
for a connection that pushes.

The typed kinds decode what `subscribe` emits, so the items must have the wire shape of the
kind: here a block, whose header fields `newHeads` keeps.

For new blocks you do not need this: [`Block.watch`](/reference/block) polls a transport that
cannot push by itself.

## Behavior

- **A transport is a value.** Wraps compose: `chain.pipe(Transport.fallback([a, b]), logged)`
  is a chain with one transport.
- **One instance per build.** State you keep in the layer, such as a counter or a cache, lives
  as long as the layer: see [Provide it once](/guides/transports#provide-it-once).
- **`params` is an array or an object.** A method defined with `Method.makeByName` passes an
  object: forward `params` as you received it.

## Next steps

- [`Transport`](/reference/transport): the two services and their types.
- [`Transport.fromLayer`](/reference/transport/from-layer): a layer of your own as the
  transport of a chain.
- [`Transport.wrap`](/reference/transport/wrap): a transport around another one, with a
  model of its own, and [`Transport.wrapSubscriptions`](/reference/transport/wrap-subscriptions)
  for what it pushes.
- [`Transport.fallback`](/reference/transport/fallback): several transports as one, and
  `Transport.custom` for a rule of your own.
- [`Transport.subscriptionsOver`](/reference/transport/subscriptions-over): the fields of a
  push connection and what the streams do when it drops.
- [`RpcError`](/reference/errors/rpc-error#fromwire) and
  [`TransportError`](/reference/errors/transport-error): what a transport fails with.
- [Custom methods](/rpc/guides/custom-methods), in the JSON-RPC layer: the other half, what
  is sent.
- [`MockProvider`](/reference/testing/mock-provider): often the transport a test needs.
