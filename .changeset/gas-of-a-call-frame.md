---
"@ethect/core": minor
---

**The frames of `callTracer` keep the gas of state apart**, on chains past the Amsterdam fork whose node gives it, as Sepolia's do. The three fields were dropped:

```ts
const frame = yield* Debug.traceTransaction(hash, { tracer: "callTracer" });
frame.regularGasUsed; // bigint | undefined
frame.stateGasUsed; // bigint | undefined, below zero for a call that gives state back
frame.gasRefund; // bigint | undefined, on the first frame
```
