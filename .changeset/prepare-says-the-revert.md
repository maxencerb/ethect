---
"@ethect/core": minor
---

**Breaking:** `UserOperation.prepare` and `prepareSponsored` fail with `Tx.Reverted` when a call reverts, as `Tx.send` does: `reason` is the error the contract declares, typed from the calls. `UserOperation.Reverted` is gone.

Before, its tag was `EstimateReverted`, its message "A call would revert", and its data was yours to decode:

```ts
UserOperation.prepare(account, calls).pipe(
  Effect.catchTag("EstimateReverted", ({ data }) => Err.decode([InsufficientBalance], data ?? "0x")),
);
```

After:

```ts
UserOperation.prepare(account, calls).pipe(
  Effect.catchTag("TxReverted", ({ reason }) => reason), // an InsufficientBalance
);
```
