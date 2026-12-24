---
"@ethect/core": minor
---

pr: #110

Deposits, withdrawals and fees of Base, OP Mainnet, Unichain and the other chains of the OP Stack, at `@ethect/core/op-stack`.

```ts
const sent = yield* Tx.send(Deposit.ether(base, { to: me, value })).pipe(Transport.on(mainnet));
const [arrived] = yield* Deposit.wait(Deposit.of(base, sent)).pipe(Transport.on(base));
```

See [Cross a bridge](https://ethect.dev/guides/bridge/).
