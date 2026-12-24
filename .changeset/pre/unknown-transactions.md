---
"@ethect/core": minor
---

pr: #99

A block no longer fails to decode when its chain has a transaction type with other fields, such as `0x76` of Tempo.

**Breaking: `nonce`, `to`, `gas`, `value` and `input` of a `Transaction.Transaction` may be `undefined`** until you compare its `type` with a name. `Transaction.Eip1559` and the others always have all five.

```ts
// before
const total = block.transactions.reduce((sum, { value }) => sum + value, 0n);
// after
const total = block.transactions.reduce((sum, { value }) => sum + (value ?? 0n), 0n);
```

**Two uses compile and now mean something else.** `to` is `undefined` when a type has no single target, and `null` is still a deployment. A value that is absent is written as `undefined`.

```ts
// before
const target = transaction.to ?? "a new contract";
// after
const target = transaction.to === undefined ? "several calls" : (transaction.to ?? "a new contract");
```
