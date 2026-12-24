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
- **A plain transfer to an account that exists keeps the 21,000 it is estimated at.** A limit does not go above 2^24, the most a transaction may have on Ethereum, unless the call was measured above it, and never above the block when the call fits in it. A `gas` you set is used as it is.
- **`Tx.Reverted` has `outOfGas`**, `true` when a mined transaction failed with the gas it had and passes with more: "The call at index 0 reverted: it ran out of gas. Send it with more: its `gas`, or `Tx.GasMargin`". It takes one request more, after a failure with no data.
- **`TestSigner` and `TestWallet`** add the margin too.

What changes for a program that is there today:

- **The account has to hold a fifth more gas at its fee cap**, except for a plain transfer. Nothing more is paid on most chains: what is not used is not taken. An account that held just enough for the estimate is now refused with `"InsufficientFunds"`. `maxFee` of `Tx.estimate` counts the margin, so what is computed with it stays right.
- **Monad charges for the limit**, so a call there costs a fifth more. Set `gas`, or a lower `Tx.GasMargin`. Its `eth_simulateV1` measures nothing, so `Tx.estimate` and a signer refuse several calls with `Tx.Unsupported` `"gas"`, and `Tx.send` sends them one by one.
- **`Tx.estimate(call).fields[0].gas`** is the limit with its margin, and no longer what `eth_estimateGas` said. `fee` is still for the gas measured, except on Monad.
- **Several calls keep the limits they had**, half as much again as each used, but never above the block, and a little more where a refund hides less than what the calls inside need.
- **A send with `maxFeePerGas`, `gasPrice` or a legacy `type` set, and no `gas`,** reads the latest block, for its limit: one request more.
- **A test that compares gas limits, or the list of requests,** of a `TestSigner` or a `TestWallet` sees both changes.
