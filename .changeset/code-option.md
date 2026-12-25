---
"@ethect/walletconnect": minor
---

**Breaking: `WalletConnect.code` gives an `Option`**, none while there is no code to show.

```ts
if (code) draw(code.uri); // before
if (Option.isSome(code)) draw(code.value.uri); // now
```
