---
"@ethect/core": minor
---

pr: #122

A key asks for a fifth more gas than the node measured. A call that needs a little more in the next block was mined, failed, and was paid for. When it still runs out, `Tx.Reverted` has `outOfGas`.

```ts
program.pipe(Effect.provideService(Tx.GasMargin, 0.5)); // half as much again, or 0 for none
```

A wallet still chooses its own gas, and a `gas` you set is used as it is. See [`Tx.GasMargin`](https://ethect.dev/reference/tx/gas-margin/).

**What changes for a program with a key, for `TestSigner` and for `TestWallet`:**

- **Breaking: the account has to hold a fifth more gas at its fee cap**, or the send fails with `"InsufficientFunds"`. What is not used is not paid. A plain transfer to an account that exists keeps its 21,000.
- **Breaking on Monad, which charges for the limit:** a call there costs a fifth more. Set `gas`, or a lower `Tx.GasMargin`. Several calls go one by one there.
- **Breaking for a test** that compares gas limits, or lists requests: a send with its fees set and no `gas` reads the latest block.
