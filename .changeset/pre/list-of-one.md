---
"@ethect/core": minor
---

**An app on one chain has its list of chains too: `Transport.layer(chain)` gives `Transport.Chains`, with that chain alone.**

**What breaks**

| Before | Now |
| --- | --- |
| `Transport.on(base)` over `Transport.layer(mainnet)` did not compile | It compiles, and fails with `TransportUnknownChain`: nothing is sent |
| `Layer.mergeAll(Transport.chains([mainnet, base]), Transport.layer(mainnet))` had the list of `Transport.chains` | It has the list of the last one, mainnet alone. Write [`Transport.fromChains(mainnet)`](https://ethect.dev/reference/transport/chains/#fromchains) over `Transport.chains`: it is one node too. `Transport.bare(mainnet)` gives no list |
| A `Transport.Chains` of your own had `get` | It has `all` too: the chains, in order |

**New**

- **[`Transport.Chains`](https://ethect.dev/reference/transport/chains/#the-service) has `all`**: the chains of the app, in the order they were given. A menu of networks takes them from there.

  ```ts
  const menu = Effect.map(Transport.Chains, ({ all }) =>
    all.map((chain) => ({ name: chain.name, pick: Connection.switchChain(chain) })),
  );
  ```

- **[`Transport.layer`](https://ethect.dev/reference/transport/layer/#a-list-of-one)** gives the list of one, on the same transport. So do `AnvilNode.http` and `AnvilNode.webSocket`.
- **[A chain has an `icon`](https://ethect.dev/reference/chain/#fields)**, for a page that lists chains.
