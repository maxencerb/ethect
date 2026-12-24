---
"@ethect/core": minor
---

pr: #131

`TestWallet` does what a real wallet does, so a test sees what a user meets: a first visit, a reload, a user who takes their time, several chains (#125, #131, #155). See [`TestWallet`](https://ethect.dev/reference/testing/test-wallet/).

**Breaking for a test:**

- `eth_requestAccounts` asks nobody when the page has the permission already. A refused connection starts from a first visit:

```ts
TestWallet.make({ accounts, approve: () => false }); // before
TestWallet.make({ accounts, approve: () => false, permitted: false }); // after
```

- Its requests run on the clock of the test, and end with its scope, with 4900. An `approve` that sleeps needs `TestClock.adjust`, or `it.live`.
- `approve` is asked once for each window: a switch to the chain it is on opens none. A second connection while one is open is refused with `-32002`.
- It has one node. On another chain it refuses to read and to send, with `4901`: use `TestWallet.onChains`. A transaction for another chain is refused with `-32602`.
- `eth_sign`, `eth_signTransaction`, `eth_signTypedData`, `eth_signTypedData_v3`, `eth_sendTransactionSync` and `eth_sendUnsignedTransaction` are refused with 4200, and so is a `wallet_` method it does not have. They went to the node. Ask the node itself:

```ts
yield* Eth.sendTransactionSync(transaction).pipe(Effect.provide(Eip1193.layer(wallet.provider))); // before
yield* Eth.sendTransactionSync(transaction); // after
```

- A batch reverts with the error of the call that failed. It was a `Revert.Unknown`. The block after it is mined empty.
- `TestWallet.profiles` answer as the wallets do today, with [other codes](https://ethect.dev/guides/what-wallets-do/) for a refused upgrade, another account or another chain. `TestWallet.Profile` has one more `_tag`, `"Safe"`.
