---
"@ethect/core": minor
---

**A send takes a `limit`: the most it pays for a unit of gas. While gas costs more, nothing new is signed.**

**What breaks**

| Before | Now |
| --- | --- |
| [`Tx.speedUp(pending, { fees, limit })`](https://ethect.dev/reference/tx/speed-up/#the-fees), and `Tx.cancel`, paid the `limit` when the `fees` were above it | `Signer.Error`, reason `FeeTooHigh`: nothing is signed. Leave out `fees`, and the raise is held under the `limit` |

**New**

- **[`Tx.limit(wei)`](https://ethect.dev/reference/tx/options/#limit)**, and the key `limit` of `Tx.send`, `Tx.submit`, `Tx.sendOnce` and `Tx.estimate`. Piped around a program, it holds for `Tx.speedUp`, `Tx.cancel` and `Signer.signTransaction` inside too.

  ```ts
  yield* vault.deposit(amount, me).pipe(Tx.send, Tx.limit(30n * Amount.gwei));
  ```

- **[`Signer.Error`](https://ethect.dev/reference/signer/#failures) has the reason `FeeTooHigh`,** with the `fee` and the `limit`. Nothing was signed, and the key of a `Tx.sendOnce` is free. A `Record` of every reason needs it.
- **A wallet or a Safe keeps no limit:** the send fails with `Tx.Unsupported` `Signing`, and nobody is asked.
- **[`TestSigner`](https://ethect.dev/reference/testing/test-signer/)** keeps one, as a signer with a key does.
- **[`Tx.Options`](https://ethect.dev/reference/tx/options/#txoptions)** is what was piped around a send, for a sending verb of your own.
- **A [`Signer.Sender`](https://ethect.dev/reference/signer/#a-sender-of-your-own) of your own** that picks its fees says so with `picksFees`, and is given the `limit`.
