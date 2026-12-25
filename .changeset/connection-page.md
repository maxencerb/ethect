---
"@ethect/core": minor
---

`Connection.page` is the wallets of a page in one layer: the list, the connection and the signer.

```ts
const App = Layer.merge(
  Connection.page({ wallets: Wallets.browser }),
  Transport.layer(mainnet),
);
```

Its options say what it does on its own: a cookie remembers the wallet for a year, and the wallet is asked again when the page opens. `remember: false` does neither. `SignOnly.page` is the same for a page that signs in and sends nothing: it ships nothing that sends. `Signer.connected`, `Connection.remembered` and the wallets, which it is made of, stay as they are.
