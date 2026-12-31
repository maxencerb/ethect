---
"@ethect/core": minor
"@ethect/walletconnect": minor
---

**Breaking:** the reason `FeeTooHigh` means something else. It says that a whole send costs more than its new `maxFee`. For a unit of gas, the option `limit` is `maxGasPrice` now, and its reason `GasPriceTooHigh`. Update both packages together: an older `@ethect/walletconnect` passes over a maximum said around its wallet.

A send takes no more in fees than its `maxFee`. With a key, the `fields` of `Tx.estimate` held it already. Nothing held a smart account. Show a person what `Tx.estimate` says, then hold the send to it:

```ts
const { maxFee } = yield* Tx.estimate(call); // in wei: show it
yield* Tx.send(call, { maxFee });
```

It counts the gas limit at the cap, the blobs, and all the calls of a list together. The cap that a key or a smart account picks is lowered to what fits. When the base fee does not fit, nothing is signed. `Tx.maxFee(wei)` is the same option, piped. [What it counts](https://ethect.dev/reference/tx/options/#maxfee), and what it does not.

| Before | Now |
| --- | --- |
| `Tx.send(call, { limit })` | `Tx.send(call, { maxGasPrice })` |
| `Tx.limit(wei)` | `Tx.maxGasPrice(wei)` |
| `Effect.catchReason("SignerError", "FeeTooHigh", ({ fee, limit }) => …)` | `Effect.catchReason("SignerError", "GasPriceTooHigh", ({ gasPrice, maxGasPrice }) => …)` |
| `Tx.Options` has a `limit` | it has a `maxGasPrice` and a `maxFee` |
| `UserOperation.prepare` takes no `limit` | it takes a `maxGasPrice` and a `maxFee` |

An options object with a `limit` does not compile, in a variable too. In JavaScript it fails with `Tx.Unsupported`, reason `InvalidOption`, before anything is asked.

For a `Signer.Sender` of your own:

| Before | Now |
| --- | --- |
| `picksFees(account)` | `capsFees(account)`: say yes when you hold both maxima, or leave it out |
| `submit({ limit })` | `submit({ maxGasPrice, maxFee })` |
| `signTransaction(account, call, fields, limit)` | `signTransaction(account, call, fields, { maxGasPrice, maxFee })` |

A sender that still says `picksFees` is asked for no maximum: a send with one fails, and nothing leaves.
