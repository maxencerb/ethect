---
title: Transport.http
description: A transport that POSTs each call to a URL, with optional JSON-RPC batching, for the chain it is piped into. It uses the HttpClient in context.
---

A transport that POSTs each call to a URL, with optional JSON-RPC batching. It uses the
`HttpClient` in context, so headers, retries and proxies are set on that client.

## Usage

```ts {7-9}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

const Http = Transport.layer(mainnet.pipe(Transport.http("https://rpc.example.com"))).pipe(
  Layer.provide(FetchHttpClient.layer),
);

const block = await Eth.blockNumber().pipe(Effect.provide(Http), Effect.runPromise);
```

`Transport.http(url)` is the way to reach a node, for a chain to come. A
[chain](/reference/chain) is piped into it, and
[`Transport.layer`](/reference/transport/layer) gives the layer of that chain. In a list of
chains, it is [`Transport.chains`](/reference/transport/chains).

`FetchHttpClient.layer` is the client built on the global `fetch`, which browsers, Node, Bun,
Deno and workers all have.

### The public URL of a chain

A chain given no transport is asked over HTTP, at its first public URL:
`Transport.layer(mainnet)` is `Transport.layer(mainnet.pipe(Transport.http(mainnet.rpc.http[0])))`.
The examples of this site that read a local node write `Transport.layer(anvil)`.

### Batching

With `batch`, the calls made together leave as one JSON-RPC batch.

```ts {8,13}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

const Http = Transport.layer(
  anvil.pipe(Transport.http("http://127.0.0.1:8545", { batch: { maxSize: 100 } })),
).pipe(Layer.provide(FetchHttpClient.layer));

const [chainId, block, gasPrice] = await Effect.all(
  [Eth.chainId(), Eth.blockNumber(), Eth.gasPrice()],
  { concurrency: "unbounded" },
).pipe(Effect.provide(Http), Effect.runPromise);
```

One HTTP request carries the three calls. See [Batching](/rpc/guides/batching) for what counts as
"made together".

### A URL with a key in it

A provider's URL often has an API key in it. Read it from the environment as a secret, and
give it as it is: the transport never writes it.

```ts {7-9}
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const Http = Layer.unwrap(
  // a Redacted<string>: printing it gives "<redacted>"
  Effect.map(Config.Redacted("RPC_URL"), (url) =>
    Transport.layer(mainnet.pipe(Transport.http(url))),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));
// Layer<Transport, ConfigError | Transport.UnknownChain>
```

A failure then names the URL `<redacted>`. See [`url`](#url) for all that changes.

### Headers and authentication

Change the requests on the client, then give that client to the transport.

```ts {6-11}
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const Authenticated = Layer.effect(HttpClient.HttpClient)(
  Effect.map(
    HttpClient.HttpClient,
    HttpClient.mapRequest(HttpClientRequest.bearerToken("my-api-key")),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));

const Http = Transport.layer(mainnet.pipe(Transport.http("https://rpc.example.com"))).pipe(
  Layer.provide(Authenticated),
);
```

Every request of the transport now carries `Authorization: Bearer my-api-key`.

### Retries

`HttpClient.retryTransient` sends a request again when it fails in a way Effect considers
transient, such as a `429` status.

```ts {7-12}
import { Effect, Layer, Schedule } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const Retrying = Layer.effect(HttpClient.HttpClient)(
  Effect.map(
    HttpClient.HttpClient,
    HttpClient.retryTransient({
      schedule: Schedule.max([Schedule.exponential("200 millis"), Schedule.recurs(3)]),
    }),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));

const Http = Transport.layer(mainnet.pipe(Transport.http("https://rpc.example.com"))).pipe(
  Layer.provide(Retrying),
);
```

The retry happens below the transport: the call only fails when the schedule ends.

:::Caution{title="A retried request is sent twice"}
A node that received `eth_sendRawTransaction` and answered too late gets it again. Retry at
this level only when every call of the transport is safe to repeat. Otherwise use
`Effect.retry` on the read calls.
:::

## Returns

`Transport.Connector<HttpClient>`

A function from a chain to that chain with its transport: `chain.pipe(Transport.http(url))`.
The transport provides [`Transport`](/reference/transport#transport) and needs an
`HttpClient`. It does not provide `Subscriptions`: HTTP cannot push.

It is no layer by itself. [`Transport.layer`](/reference/transport/layer) and
[`Transport.chains`](/reference/transport/chains) take the chain it gives, and it is a
member of [`Transport.fallback`](/reference/transport/fallback).

## Parameters

### url

- **Type:** `Transport.Url | URL`

Where the calls are POSTed. A `Transport.Url` is a `string`, or a `Redacted<string>` for a URL
that is a secret.

```ts {7}
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const Http = Transport.layer(
  mainnet.pipe(Transport.http(new URL("https://rpc.example.com/v1"))),
).pipe(Layer.provide(FetchHttpClient.layer));
```

A plain string or a `URL` says the URL is not a secret. A `Redacted` one is unwrapped only
where the request is made, and nothing of it is written anywhere else.

| | A `string` or a `URL` | A `Redacted<string>` |
| --- | --- | --- |
| the `message` of a failure | names the URL | names it `<redacted>`, or `<redacted:label>` when it has a label |
| the `cause` of a failure | the HTTP client's error, which holds the request | a plain error: the tag of the client's error, and its message without the URL |
| a body the server answered with (`reason.body`) | as it was sent | without the URL, where the server repeats it |
| the message of the node's own error | as it was sent | without the URL, where the node repeats it |
| the HTTP client's span | recorded, with the URL as an attribute | not recorded |
| the failure, encoded by its [Schema](/reference/errors/transport-error#as-a-schema) to cross a wire | the URL is in its `message`. The `cause` is never written | nothing of the URL. The `cause` is never written |

```ts {8-10}
import { Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

declare const url: string; // from a secret store, never written in the code

const Http = Transport.layer(
  mainnet.pipe(Transport.http(Redacted.make(url, { label: "mainnet" }))),
).pipe(Layer.provide(FetchHttpClient.layer));
// a failure says: The HTTP request to <redacted:mainnet> failed
```

The URL is looked for as it was given, as a URL parser writes it, and by its parts: the host,
the path, the query, and each long piece of the path and of the query, which is where a key
is.

- **The `data` of a node's error is passed on as it is.** It holds the bytes of a revert,
  which no text is taken out of.
- **What you add to the `HttpClient` yourself still sees the request.** A client that logs
  its requests logs their URL.

### options (optional)

- **Type:** `Transport.HttpOptions`

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `batch` | `{ window?, maxSize? }` | no batching | Sends the calls made within `window` of each other as one JSON-RPC batch. |
| `batch.window` | a `Duration` input, such as `"10 millis"` | the current tick | How long calls are collected before the batch leaves. |
| `batch.maxSize` | `number` | `1000` | The most calls one batch holds. More calls make more batches. |

```ts {7}
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";

const node = Transport.http("http://127.0.0.1:8545", {
  batch: { window: "10 millis", maxSize: 50 },
});

const Http = Transport.layer(anvil.pipe(node)).pipe(Layer.provide(FetchHttpClient.layer));
```

Pass `batch: {}` for the defaults. Without `batch`, every call is a request of its own.

## Behavior

- **One POST per call**, with `Content-Type: application/json`. With `batch`, one POST per
  batch, and the body is a JSON array even when the batch holds one call.
- **Ids count up from 0** for each transport that is built.
- **An error status can still be an answer.** When a response has a non-2xx status and its
  body is a JSON-RPC response, the body is used: a `429` that carries a JSON-RPC error fails
  with `RpcError`, not with `HttpStatus`.
- **An error that names no request is still the node's error.** A body whose `error` comes
  with a `null` id, or with none, fails the call with that `RpcError`.
- **Batch answers are matched by id**, in any order. A call whose answer is missing from the
  batch fails alone, with `MalformedResponse`, and so does the call named by an entry that is
  not JSON-RPC. A single error in place of the array fails every call of the batch with that
  error.
- **A call that cannot be written as JSON fails alone** with `Unserializable`. The batch is
  sent without it.
- **Batching needs concurrency.** Calls share a batch when they start together, as with
  `Effect.all` and `concurrency: "unbounded"`. Calls run one after the other are one request
  each. See [Batching](/rpc/guides/batching).
- **Identical calls are not merged.** Two `Eth.blockNumber()` in one batch are two entries.
- **No timeout.** Interrupting the call, for example with `Effect.timeout`, aborts the HTTP
  request.
- **A secret URL is never written.** With a `Redacted` URL, no failure, log or span of the
  transport holds it: see [`url`](#url).
- **A member of a merged transport is named by its host.** In
  [`Transport.custom`](/reference/transport/fallback#custom), the `name` of this transport is
  the host of its URL, and `<redacted>` for a secret one.

## Errors

Failures of the transport itself are [`TransportError`](/reference/errors/transport-error)s.
Their `reason` says which:

| Reason | When |
| --- | --- |
| `Unreachable` | the HTTP request failed: no connection, a DNS failure, a refused port |
| `HttpStatus` | a non-2xx status whose body is not JSON-RPC. The reason carries `status` and `body`. |
| `MalformedResponse` | the body is not JSON, not a JSON-RPC response, or empty. The reason carries `body`. |
| `Unserializable` | the request cannot be written as JSON. Nothing was sent. |

A JSON-RPC error in the answer is an [`RpcError`](/reference/errors/rpc-error), as on every
transport.
