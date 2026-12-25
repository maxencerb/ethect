---
"@ethect/core": patch
---

**`MessagePassed` is exported from `@ethect/core/op-stack`**: the event of the L2 for each withdrawal that is started. A person who lost the hash of the first transaction finds it again:

```ts
const found = yield* Ev.logs(MessagePassed, { args: { sender }, fromBlock });
yield* Withdrawal.of(base, { logs: found.map(({ log }) => log) });
```
