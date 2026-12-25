---
"@ethect/core": minor
---

pr: #131

`Transport.fromChains(mainnet)` gives a layer one chain of `Transport.chains`, so that ENS needs no second node.

```ts
const App = Ens.layer().pipe(
  Layer.provide(Transport.fromChains(mainnet)),
  Layer.provideMerge(Transport.chains([mainnet, base])),
);
```

See [Render on the server](https://ethect.dev/guides/ssr/), for the balances of an account in the first render.

**Breaking:** inside a transport that cannot push, `Block.watch` and the streams of events follow its own node. They followed the one of the transport around it, which could be on another chain.
