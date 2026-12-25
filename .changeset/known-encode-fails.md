---
"@ethect/core": minor
---

**Breaking.** `encode` of `Delegation.simple7702`, `metaMask`, `calibur` and `erc7821(…)` fails with `AbiError` for a call the account would not run as it is written.

A deployment used to be written as a payment to the zero address, and a call to the zero address as a call to the account itself for all but `simple7702`. A smart account made with one of them fails the same way.

```ts
// before: Effect<Hex>, and the ether of the deployment went to the zero address
Delegation.simple7702.encode([{ to: undefined, data: creation, value: 1n }]);

// after: Effect<Hex, AbiError>
Delegation.simple7702
  .encode([{ to: undefined, data: creation, value: 1n }])
  .pipe(Effect.catchTag("AbiError", ({ message }) => Effect.logError(message)));
```
