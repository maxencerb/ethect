---
"@ethect/core": minor
---

pr: #119

`Connection.disconnect` can have the wallet forget the page, so that the next connection asks the user again:

```ts
const Sources = Wallets.browser.pipe(Wallets.map(Wallets.revoking));
```
