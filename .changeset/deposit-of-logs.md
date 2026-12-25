---
"@ethect/core": patch
---

**`Deposit.of` takes logs**, as `Deposit.describe`, `Deposit.transactions` and `Withdrawal.of` do. A receipt is still one. An approval and a deposit sent together give one receipt or two, depending on the wallet, and nobody has to guess which holds the deposit:

```ts
const logs = receipts.flatMap((receipt) => receipt.logs);
yield* Deposit.wait(Deposit.of(base, { logs })).pipe(Transport.on(base));
```

With no deposit in the logs, `from` is the zero address. A receipt that is listed twice counts once, here and in `Withdrawal.of`.
