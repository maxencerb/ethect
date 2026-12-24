---
"@ethect/core": minor
---

pr: #112

`Tx.simulate` works with USDT, and `Call.all` takes a list inside a record.

```ts
const { price, balances } = yield* Call.all({
  price: Oracle(ORACLE).price(),
  balances: borrowers.map((user) => Erc20(USDC).balanceOf(user)),
});
```

- **Breaking:** a simulated `transfer`, `approve` or `transferFrom` that returns nothing gives `true` where there is a contract, as `SafeERC20` does. It was an `AbiError`.
- **Breaking in a type:** `gas` of a [`Tx.Simulation`](https://ethect.dev/reference/tx/simulate/) is a tuple with one entry per call. One you build in a test needs as many.

```ts
const simulation: Tx.Simulation<[A, B]> = { results, gas: limits }; // before
const simulation: Tx.Simulation<[A, B]> = { results, gas: [first, second] }; // after
```
