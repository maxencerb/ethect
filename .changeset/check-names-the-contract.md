---
"@ethect/core": minor
---

**Breaking.** `Delegation.check(authorization, { delegate })` also says whether the authorization is for the contract you pay for. Whoever signs chooses the contract. One for another contract fails with `Delegation.Skipped` and the new reason `Delegate`, before a node is asked.

`check` now takes a second argument, so it is no longer passed bare to `Effect.forEach`. A `switch` over the reasons of `Delegation.Skipped` has one more case.

```ts
// before
Effect.forEach(list, Delegation.check);

// after
Effect.forEach(list, (each) => Delegation.check(each));
```
