---
"@ethect/core": minor
---

**A program says how a chain is reached: a chain alone does not compile. `Transport.http()` asks the node that the chain names.**

**What breaks**

| Before | Now |
| --- | --- |
| `Transport.layer(mainnet)`, and `Transport.bare` | `Transport.layer(mainnet.pipe(Transport.http()))` |
| `Transport.chains([mainnet, base])`, and `Transport.bareChains` | `Transport.chains([mainnet, base].map(Transport.http()))` |
| `mainnet.pipe(logged)`, a wrap on a chain alone | `mainnet.pipe(Transport.http(), logged)` |
| `url ? mainnet.pipe(Transport.http(url)) : mainnet` | `mainnet.pipe(url ? Transport.http(url) : Transport.http())` |
| the same with `Transport.webSocket(url)` | `url ? mainnet.pipe(Transport.webSocket(url)) : mainnet.pipe(Transport.http())` |
| `Chain.Any` | `Chain.Chain`: a chain with its node is one too |
| `Transport.Needs<typeof mainnet>` was `HttpClient` | `never`: a chain alone has no transport |
| `custom`, the name in metrics and failures of `Transport.fromLayer` over a transport of ethect | the name of that transport: its host, or `ipc` |

In plain JavaScript, a chain alone now fails with `TransportUnknownChain`, and the message says what to write.

**New**

- **[`Transport.http()`](https://ethect.dev/reference/transport/http/#the-node-of-the-chain)**, with no URL, asks the first URL of the chain's `rpc.http`. A chain you define names your node, `anvil` the one on your machine, and the others of `@ethect/core/chains` a public one, which takes few requests.

  ```ts
  const mine = Chain.make({
    id: 4242,
    name: "My chain",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpc: { http: ["http://10.0.0.5:8545"] },
  });

  const Node = Transport.layer(mine.pipe(Transport.http())).pipe(
    Layer.provide(FetchHttpClient.layer),
  );
  ```

- **[`Transport.webSocket()`](https://ethect.dev/reference/transport/web-socket/#the-node-of-the-chain)** opens the first URL of the chain's `rpc.webSocket`, in the same way.
- A URL that is `undefined` is not one that was left out: `Transport.http(process.env.RPC_URL)` does not compile, and where no type says it, the layer fails. No call goes to a public node unasked.
- A program that reads through its wallet, or over a WebSocket, ships no HTTP client.
