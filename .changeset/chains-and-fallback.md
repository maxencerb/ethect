---
"@ethect/core": minor
---

**Breaking: a transport is said for a chain.** `Transport.http(url)`, `Transport.webSocket(url)`, `Transport.ipc()` and `Transport.eip1193(provider)` no longer return a layer. Each returns a `Transport.Connector`: the way to reach a node, for a chain to come. A chain is piped into it, and `Transport.layer` makes the layer. A transport that was not told its chain does not compile where a layer is wanted.

```ts
// before
const Http = Transport.http(url);
const Chains = Transport.chains({ 1: Transport.http(url), 8453: Transport.http(other) });
const onBase = program.pipe(Transport.on(8453));

// after
import { base, mainnet } from "@ethect/core/chains";

const Http = Transport.layer(mainnet.pipe(Transport.http(url)));
const Chains = Transport.chains([mainnet.pipe(Transport.http(url)), base]);
const onBase = program.pipe(Transport.on(base)); // or Transport.on(8453)
```

- `Transport.layer(chain)` is the transport of an app on one chain. Its node is asked `eth_chainId` when the layer is built, and one on another chain fails it with `TransportUnknownChain`, which is now in the type of the layer: `Layer.orDie` removes it. A node that cannot be asked is not refused.
- `Transport.chains` takes a list of chains in place of a record by chain id. Of two entries with one id, the last is the chain. `Transport.on` takes a chain or its id.
- A chain given without a transport, `Transport.layer(mainnet)`, is asked over HTTP at its first public URL. A chain with neither fails with `TransportUnknownChain` when it is used.
- A wallet on whatever chain its user chose is `Eip1193.layer(provider)`: what `Transport.eip1193(provider)` was. `Transport.eip1193(provider)` is now the connector, for a chain read through a wallet.
- `Transport.fromLayer(layer)` makes a connector of a layer of your own: a transport you wrote, or the mock of a test.

**Breaking: a chain is made with `Chain.make`.** It is plain data that pipes. `rpcUrls` is `rpc: { http, webSocket? }`, and `explorer` is `explorers: [{ name, url }]`. It gains `blockTime`, `contracts` (`multicall3` and `ensUniversalResolver`, each `{ address, blockCreated }`), `testnet` and `sourceId`. `Connection.switchChain(chain)` offers a wallet the public URLs of the chain, never the transport it was piped into.

`@ethect/core/chains` is a new entry point with ten chains ported from viem: `mainnet`, `sepolia`, `base`, `baseSepolia`, `optimism`, `optimismSepolia`, `arbitrum`, `arbitrumSepolia`, `polygon` and `anvil`. Each is a constant, so a program ships the chains it imports. `vp run @ethect/core#verify:chains` checks each deployment block against a public node: no code the block before, code at the block.

The chain sets the defaults of its transport:

- `contracts.multicall3` says where reads are merged, and from which block. The first merged read no longer finds it out: on a chain that names Multicall3 nothing is probed, and at a block before `blockCreated`, or on a chain that names none, the code is placed with the call from the start.
- `blockTime` is how often `Block.watch` asks a transport that cannot push, before two blocks were seen. The parent of the first block is no longer read to measure it.
- `Transport.chainId` and `Call.chainId` read the id from the chain, without a request.

A transport provided without a chain, such as `Eip1193.layer(provider)`, finds these out by asking, as before.

Several transports for one chain, as one:

```ts
const Base = Transport.layer(
  base.pipe(
    Transport.fallback([
      Transport.http("https://base.example"),
      Transport.http("https://mainnet.base.org"),
    ]),
  ),
);
```

- `Transport.fallback(members, { when?, cooldown? })` asks the first member, and the next one when it fails as a node fails. `Transport.weighted([[member, weight], …], options?)` draws a member by weight, then falls back in order. `Transport.custom(members, route)` sends each request where `route` says, and is what the two others are written with.
- `when` defaults to `Transport.isNodeFailure`: every `TransportError` but `Unserializable`, and the `RpcError` reasons `MethodNotFound`, `MethodNotSupported`, `LimitExceeded`, `ResourceUnavailable`, `InternalError` and `ExecutionTimeout`. A revert, bad params or a rejected transaction is the answer: no other member is asked.
- A member that failed is asked after the others for `cooldown`, 30 seconds by default. It is still asked when no other answers.
- Each member is asked `eth_chainId` before its first request. One on another chain serves nothing: its requests fail with a `TransportError` whose `cause` is a `TransportUnknownChain`, and no other member is asked.
- A merged transport pushes when one member does. A subscription is held by the first member that can push, and moves to the next when its connection is lost.
- They nest, and they pipe into a chain like any other. A program that names `Transport.fallback` ships neither `weighted` nor `custom`.

A transport around another one:

```ts
const limited = Transport.wrap({
  state: Semaphore.make(8),
  request: (request, next, { state: permits }) => permits.withPermits(1)(next(request)),
});

const Base = Transport.layer(base.pipe(Transport.http(url), limited, Transport.measured));
```

- `Transport.wrap({ state?, request?, subscribe? })` gives a wrap: it pipes after a transport, goes around the public URL of a chain that was given none, and composes with `flow` as one member of a merged transport. It stays the transport of its chain, and pushes when the transport it is around does.
- `request(request, next, { chain, transport, state })` is given each request. It sends it on with `next`, changed or not, or answers it. It fails as a transport fails, and adds no failure type. `eth_subscribe` and `eth_unsubscribe` go through it.
- `subscribe(params, next, self)` is around each subscription: the stream of the times the node takes it, each with its `items`. It is never called on a transport that does not push.
- `state` is an effect, run once for each transport when its layer is built: once for each chain, and once for each member of a merged transport. It runs in the scope of the layer and can read `Transport.Where`, `{ chain, transport }`. What it needs, and what `request` and `subscribe` need, is needed by the layer of the chain.
- `Transport.measured` is a wrap of the library, and is not on by default. Each request is a span named by its method, and updates `Transport.metrics`: `ethect_transport_requests`, `ethect_transport_duration` and `ethect_transport_failures`. The attributes are `rpc.method`, `chain.id` and `transport`, with `error` and `error.code` on a failure. Neither the URL nor the params are written.

One `Eth.getBalance` over HTTP, with its chain, is 160.8 kB minified and 53.8 kB gzipped, from 157.3 kB and 52.6 kB. `Transport.fallback` over two URLs adds 12.9 kB, 4.7 kB gzipped. A wrap adds 10.2 kB, 3.6 kB gzipped, and `Transport.measured` 15.0 kB, 5.4 kB gzipped: a program that names neither ships neither.
