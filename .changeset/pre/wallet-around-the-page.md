---
"@ethect/core": minor
---

pr: #96

A page opened in the browser of a wallet's app connects to that wallet as it loads, with the `Connection.reconnect` you already run. A wallet that the user disconnected is not connected again until they click. See [Inside a wallet](https://ethect.dev/guides/inside-a-wallet/).

**Breaking:**

- `Connection.reconnect` can prompt, inside a wallet only, and also from a `disconnected` state. To keep it silent there:

```ts
Wallets.browser.pipe(Wallets.map((wallet) => ({ ...wallet, host: false })));
```

- The state after `Connection.disconnect` has `left`, the wallet that was disconnected, and what is stored is `{"v":1,"left":"io.metamask"}`. Inside a wallet, both have `host: true`. Compare `status`, not the whole object.
- `Connection.disconnect` waits for the `disconnect` of the wallet, when it has one.
