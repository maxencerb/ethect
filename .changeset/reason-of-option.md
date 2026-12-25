---
"@ethect/walletconnect": minor
---

**Breaking: `WalletConnect.reasonOf` gives an `Option`**, as everything of ethect that may be missing.

```ts
WalletConnect.reasonOf(error)?._tag; // before
Option.getOrUndefined(WalletConnect.reasonOf(error))?._tag; // now
```
