---
"@ethect/core": minor
---

A key asks for a fifth more gas than the node measured, and a transaction that ran out of gas says so.

A node measures a call on the last block, and the transaction runs in a later one: a vault pays its interest out, and the withdrawal needs a little more. With the estimate as its limit it was mined, failed, and was paid for.

```ts
yield* Vault(vault).withdraw(amount, me, me).pipe(Tx.send); // the estimate, and a fifth

// half as much again, or 0 for the estimate as it is: for one send, or around a program
program.pipe(Effect.provideService(Tx.GasMargin, 0.5));
```

- **`Tx.GasMargin`** is the share added, `0.2` by default. It is for `Signer.privateKey`, `Signer.fromSign` and `Signer.make`, to send and in `Signer.signTransaction`. A wallet in a browser still chooses its own gas.
- **A plain transfer keeps 21,000.** A limit never goes above 2^24, the most a transaction may have on Ethereum, nor above the limit of the block, unless the estimate is already. A `gas` you set is used as it is.
- **`Tx.Reverted` has `outOfGas`**, `true` when a mined transaction used its whole limit: "The call at index 0 reverted: it ran out of gas, its transaction used its whole limit".
- **`TestSigner` and `TestWallet`** add the margin too.

What changes for a program that is there today:

- **The account has to hold a fifth more gas at its fee cap**, except for a plain transfer. Nothing more is paid on most chains: what is not used is not taken. An account that held just enough for the estimate is now refused with `"InsufficientFunds"`. `maxFee` of `Tx.estimate` counts the margin, so what is computed with it stays right.
- **Monad charges for the limit**, so a call there costs a fifth more. Set `gas`, or a lower `Tx.GasMargin`.
- **`Tx.estimate(call).fields[0].gas`** is the limit with its margin, and no longer what `eth_estimateGas` said. `fee` is still for the gas measured, except on Monad.
- **Several calls keep the limits they had**, half as much again as each used, but for a plain transfer among them, now 21,000 and not 31,500.
- **A send with both fees set and no `gas`** reads the latest block, for its limit: one request more.
- **A test that compares gas limits, or the list of requests,** of a `TestSigner` or a `TestWallet` sees both changes.
