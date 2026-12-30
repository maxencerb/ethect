---
"@ethect/core": patch
---

`Tx.Fees` is the rule for the fees of every transaction of a program, `Tx.speedUp` and `Tx.cancel` included. The default stays twice the base fee and the tip. See [`Tx.Fees`](https://ethect.dev/reference/tx/fees/).

```ts
program.pipe(
  Effect.provideService(Tx.Fees, ({ base, tip }) => ({
    maxFeePerGas: (base * 12n) / 10n + tip,
    maxPriorityFeePerGas: tip,
  })),
);
```
