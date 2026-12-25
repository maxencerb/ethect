---
"@ethect/core": minor
---

`TestPaymaster`, from `@ethect/core/testing`: a paymaster on the anvil of a test, for `SmartAccount.sponsored`. The account needs no ETH, and `approve` says which operations it refuses, as a service would:

```ts
const Refuses = TestPaymaster.layer({ approve: () => false });
```
