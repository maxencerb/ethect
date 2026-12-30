---
"@ethect/core": patch
---

Ether that is sent to nobody is refused. A call with no `to` and no code to deploy, by a misspelt field or an address that is `undefined`, made an empty contract that kept the ether, and its receipt said success. It no longer compiles. Without types, `Tx.send` and every other verb fail with a `Tx.Unsupported`, reason `Creation`, before any call of the list is signed. `Safe.prepare` and `UserOperation.prepare` say it in the same words.

```ts
Tx.send({ address: bob, value }); // before: sent, and lost. Now: does not compile
Tx.send({ to: bob, value });
```

**Breaking:** `Call.Call` takes no `{ value }` alone, and no `{ to?: Address; value: bigint }`.

```ts
const pay = (tip: { to?: Address.Address; value: bigint }) => Tx.send(tip); // before
const pay = (tip: { to: Address.Address; value: bigint }) => Tx.send(tip); // after
```
