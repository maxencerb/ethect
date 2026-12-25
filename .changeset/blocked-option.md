---
"@ethect/core": minor
---

**Breaking: `CoinbaseWallet.blocked` gives an `Option`**, none while no request waits for a click.

```ts
if (blocked) show(blocked.open); // before
if (Option.isSome(blocked)) show(blocked.value.open); // now
```
