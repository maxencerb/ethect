---
title: Tx.Broadcast
description: How the bytes a local signer signed reach the network. The default is eth_sendRawTransaction on the transport, and one function replaces it.
---

How the bytes a local signer signed reach the network. The default is `eth_sendRawTransaction`
on the transport, and one function replaces it.

## Usage

```ts title="relay.ts" {8,15-19,22}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { type Hex, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

/** `eth_sendRawTransaction` on the transport in context: the method of the JSON-RPC layer. */
export const send = (raw: Hex.Hex) => Eth.sendRawTransaction(raw);

const Relay = Transport.layer(mainnet.pipe(Transport.http("https://relay.example"))).pipe(
  Layer.provide(FetchHttpClient.layer),
);

/** Signed bytes go to the relay, which is built once. */
export const ViaRelay = Layer.effect(Tx.Broadcast)(
  Effect.map(Layer.build(Relay), (relay) => ({
    send: (raw: Hex.Hex) => Effect.provide(send(raw), relay),
  })),
);

// Whatever sends inside this goes out through the relay.
const signature = Signer.signMessage("hello").pipe(Effect.provide(ViaRelay));
```

`Tx.Broadcast` is a reference: it has a default, so a program needs to provide nothing. Only
signers that sign here use it: [`Signer.privateKey`](/reference/signer/private-key),
[`Signer.fromSign`](/reference/signer/from-sign), [`Signer.make`](/reference/signer/make). A
wallet sends what it signs itself.

### For one part of a program

A reference is replaced for what is inside, like any service.

```ts {8}
import { Effect } from "effect";
import { type Signer, type Transport, Tx } from "@ethect/core";

declare const relay: Tx.Broadcast["send"];

/** `program` sends through the relay, and the rest of the application as before. */
const privately = <A, E>(program: Effect.Effect<A, E, Signer.Sender | Transport.Transport>) =>
  program.pipe(Effect.provideService(Tx.Broadcast, { send: relay }));
```

### Two nodes at once

The first node that takes the transaction gives its hash. A node that refuses or does not
answer loses nothing, as long as the other one takes it.

```ts {11-16}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { send } from "./relay";

const Other = Transport.layer(mainnet.pipe(Transport.http("https://other.example"))).pipe(
  Layer.provide(FetchHttpClient.layer),
);

export const ToBoth = Layer.effect(Tx.Broadcast)(
  Effect.map(Layer.build(Other), (other) => ({
    // the node of the program, and the other one
    send: (raw: `0x${string}`) => Effect.raceAll([send(raw), Effect.provide(send(raw), other)]),
  })),
);
```

## The reference

- **Type:** `Context.Reference<Tx.Broadcast>`

| Member | Type | Does |
| --- | --- | --- |
| `send` | `(raw: Hex) => Effect<Hash, Transport.Error \| CodecError, Transport.Transport>` | hands signed bytes to the network, and gives the hash of the transaction |

`send` runs with the `Transport` of whoever sends, and may use it or not.

## Behavior

What `send` answers is what the signer acts on. The whole table is on
[`Signer.Nonces`](/reference/signer/nonces#what-the-node-answered).

- **A hash means accepted.** The nonce is used.
- **An `RpcError` means refused.** The nonce is given back, unless the message says
  "already known", which is accepted, or "nonce too low".
- **A `TransportError` means no answer.** `send` is called again with the same bytes: 200 ms
  later, then twice as long each time up to 5 s, for 2 minutes. Make `send` safe to call twice
  with the same bytes: a node answers "already known", which is fine.
- **A `CodecError` is read as a `TransportError`.** An answer that is no hash is no answer:
  the same bytes are sent again. Bytes that could not be written never left, and are not.
- **The account's count and its transactions are still read from the node of the program.** A
  relay only gets the bytes. After "nonce too low", the signer asks its own node whether it
  has the transaction.
- **It is not used by `Signer.signTransaction`,** which sends nothing.

## Errors

`send` fails with what a method of the JSON-RPC layer fails with: an `RpcError` when the
transaction is refused, a `TransportError` when nobody answered, a
[`CodecError`](/reference/errors/codec-error) when the answer is no hash. So
[`Eth.sendRawTransaction`](/rpc/eth/send-raw-transaction) is a `send` as it is. What a relay
says in another way has to be turned into one of the three.

The signer that sends fails with a [`Transport.Error`](/reference/transport#types) alone: a
`CodecError` reaches you as a `TransportError`, with the `CodecError` as its `cause`.

## Under the hood

::Trace

The default, on the `Transport` in context:

:::Requests
::Request{to="node" method="eth_sendRawTransaction(raw)" gives="the hash of the transaction"}
:::
