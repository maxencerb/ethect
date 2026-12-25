---
"@ethect/core": minor
---

**A URL and its secrets come from the environment, a node can have headers of its own, and one that does not answer says why.**

**What breaks**

| Before | Now |
| --- | --- |
| `Transport.fallback(nodes, { when: isLate })`, and `Transport.weighted` | `Transport.fallback(nodes, { while: isLate })` |
| `Effect.provideService(Transport.Retries, { when: () => false })` | `Effect.provideService(Transport.Retries, { while: () => false })` |
| `Transport.custom(members, route)` | `Transport.routed(members, route)` |
| `Transport.When` | `(error: Transport.Error) => boolean` |
| A node that answers 307 or 308 was followed: the host it named got your transaction | The call fails with `HttpStatus`. Give the URL the message names |
| `mainnet.pipe(Transport.eip1193(provider))` read whatever chain the wallet had moved to | `TransportError`, reason `WrongChain`, until the wallet is back |
| A read through a wallet waited without end | It fails with `Timeout` after 30 seconds. `Transport.Timeout` changes that |

In plain JavaScript nothing tells of an old `when`: it is ignored, and the default applies.

To follow a redirect as before, give this beside `FetchHttpClient.layer`:

```ts
Layer.succeed(FetchHttpClient.RequestInit)({ redirect: "follow" });
```

**New**

- **[`Transport.httpConfig`](https://ethect.dev/reference/transport/http/#httpconfig)**, **[`Transport.webSocketConfig`](https://ethect.dev/reference/transport/web-socket/#websocketconfig)** and **[`Signer.privateKeyConfig`](https://ethect.dev/reference/signer/private-key/#privatekeyconfig)** take a `Config` of Effect. A failure names the variable, and never its value.

  ```ts
  const Script = Layer.merge(
    Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY")),
    Transport.layer(mainnet.pipe(Transport.httpConfig(Config.Redacted("RPC_URL")))),
  ).pipe(Layer.provide(FetchHttpClient.layer));
  ```

- **[`headers`](https://ethect.dev/reference/transport/http/)** of `Transport.http` go to that node alone: `Transport.http(url, { headers: { authorization: Redacted.make(token) } })`. No failure, log or span holds a `Redacted`.
- **A user and a password in a URL** are sent as an `Authorization` header, over HTTP, and over a WebSocket whose constructor takes headers. No failure, log or span holds them.
- **[`Transport.webSocket`](https://ethect.dev/reference/transport/web-socket/)** takes a `URL`, as `Transport.http` does.
- **[`Transport.isTransient`](https://ethect.dev/reference/errors/transport-error/)** takes any failure, and is `false` for one that is no `Transport.Error`.

**Repaired**

- A payment could be made twice with `HttpClient.retryTransient`: the node took the first copy, the second got HTTP 429, and the send said nothing had left. It follows its hash.
- Over a socket, an answer whose `id` was an object broke the connection, and payments in flight were called unsent. They fail with `ConnectionLost`: they may have left.
- With `Transport.http(url, { batch })`, a payment that a server answered twice, taken and then "already known", failed. It has its result.
- On a server that stops a request when its visitor leaves, as Cloudflare Workers do, a transport could fail every later request after 30 seconds.
- An answer with the id of another request was taken for the answer. It is a `MalformedResponse`.
- With `HttpClient.filterStatusOk`, a revert sent with HTTP 500 became a failed request, and was asked four times. It is a revert, and a 429 keeps its `Retry-After`.
- An error whose `data` is nested a few thousand levels deep ended the program with a `RangeError`. It is an `RpcError`.
- When the clock of the machine was set back an hour, a node of `Transport.fallback` that had failed once came last for that hour. It comes back after its cooldown.
- A subscription on a wrong `wss://` URL waited for ever and printed nothing. The log has one warning for each outage, and a line for its end.
- A node or a socket that does not answer says why: a page of HTML, the text of an HTTP error, a server without TLS, a request the browser blocked.
- A failure names the chain, `Ethereum (chain 1)`, where it gave the number alone. The hover of `mainnet` names its public node.
- A call in a JSON-RPC batch costs about a tenth less to send.
