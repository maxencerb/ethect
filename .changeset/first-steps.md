---
"@ethect/core": minor
---

A simulation with USDT works, `Call.all` takes a list inside a record, and the gas of a simulation is a tuple.

```ts
// USDT returns nothing where ERC-20 says `bool`: its simulation gives `true`
const { results, gas } = yield* Tx.simulate(
  [Erc20(USDT).approve(ROUTER, amount), Router(ROUTER).swap(USDT, amount)],
  { from: me, method: "simulateV1" },
);
const [approval, swap] = gas; // two `bigint`

const { price, balances } = yield* Call.all({
  price: Oracle(ORACLE).price(),
  balances: borrowers.map((user) => Erc20(USDC).balanceOf(user)),
});
```

- **Tokens that return nothing.** `Tx.simulate` gives `true` for a `transfer`, an `approve` or a `transferFrom` of `Erc20` that returned no data, as OpenZeppelin's `SafeERC20` does. An address with no code answers the same, so `Tx.simulate` then asks `eth_getCode`, once per address, and fails with an `AbiError` where there is no contract. A token that returns a `bool` costs no request. `Fn.decode` still reads no data as an `AbiError`.
- **The message of an empty answer names both causes**: "there may be no contract at 0x…, or the one there does not return what the ABI says".
- **`Call.all`**: a value of a record may be a list of calls, one level deep, read at the block of the others.
- **`gas` of a simulation** has one entry per call. `Tx.Simulation` has a second type parameter, what `gas` is when nothing was measured.

What changes for a program that is there today:

- A simulated `transfer`, `approve` or `transferFrom` that returned no data gives `true` where there is code, also for a contract that accepts any call. It was an `AbiError`.
- A program that builds a `Tx.Simulation` of its own, in a test for instance, gives `gas` one entry per call:

```ts
// before
const simulation: Tx.Simulation<[A, B]> = { results, gas: limits }; // limits: ReadonlyArray<bigint>
// after
const simulation: Tx.Simulation<[A, B]> = { results, gas: [first, second] };
```
