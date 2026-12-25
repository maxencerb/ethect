---
"@ethect/core": minor
---

**A public node is named where it is used, and a chain with no node does not compile.**

**What breaks**

| Before | Now |
| --- | --- |
| `Transport.layer(mainnet)`, and `Transport.bare` | `Transport.layer(mainnet.pipe(Transport.publicNode))` |
| `Transport.chains([mainnet, base])`, and `Transport.bareChains` | `Transport.chains([mainnet, base].map(Transport.publicNode))` |
| `mainnet.pipe(logged)`, a wrap on a chain alone | `mainnet.pipe(Transport.publicNode, logged)` |
| `url ? mainnet.pipe(Transport.http(url)) : mainnet` | `mainnet.pipe(url ? Transport.http(url) : Transport.publicNode)` |
| the same with `Transport.webSocket(url)` | `url ? mainnet.pipe(Transport.webSocket(url)) : mainnet.pipe(Transport.publicNode)` |
| `Transport.layer(anvil)` | `Transport.layer(anvil.pipe(Transport.http("http://127.0.0.1:8545")))` |
| `Chain.Any` | `Chain.Chain`: a chain with its node is one too |
| `Transport.Needs<typeof mainnet>` was `HttpClient` | `never`: a chain alone has no node |
| `custom`, the name in metrics and failures of `Transport.fromLayer` over a transport of ethect | the name of that transport: its host, or `ipc` |

A chain alone was read at a public node, and no line said so. In plain JavaScript, it now fails with `TransportUnknownChain`, and the message says what to write.

**New**

- **[`Transport.publicNode`](https://ethect.dev/reference/transport/http/#publicnode)** is the first public node of the chain. Somebody else runs it, and it takes few requests: it is for trying something, or for the last member of a `Transport.fallback`.

  ```ts
  const Node = Transport.layer(mainnet.pipe(Transport.publicNode)).pipe(
    Layer.provide(FetchHttpClient.layer),
  );
  ```

- A program that reads through its wallet, and names no public node, ships no HTTP client.
