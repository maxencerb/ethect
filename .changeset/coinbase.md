---
"@ethect/core": minor
---

**A payment with Coinbase Wallet goes out on the chain it was asked for, and a blocked popup says what to do.**

**What breaks**

| Before | Now |
| --- | --- |
| `if (blocked) show(blocked.open)` on `CoinbaseWallet.blocked` | `if (Option.isSome(blocked)) show(blocked.value.open)` |
| A `CoinbaseWallet.Blocked` written by hand | It needs its `message` |

The old `if (blocked)` still compiles in places: an `Option` is always there, so it is always true.

**New**

- **[`message`](https://ethect.dev/reference/coinbase/popup/)** of what `CoinbaseWallet.blocked` gives says why no popup opened, and tells the user to allow popups, or to open the page outside of its frame.

**Repaired**

- A payment could go out on another chain, when the page or another tab had changed chain before the click that opens the popup, or just before the request.
- A payment that was made could end as `Tx.Lost`: the wallet wrote something else beside its hash, or the page was on another chain than the batch.
- A payment the wallet was never asked for ended as `Tx.Lost`. It is a `Signer.Error`, and can be sent again.
- A request made as the popup closed was lost: a signature ended as a refusal, a payment as `Tx.Lost`. It has a popup of its own.
- An extension that blocks the popup made the request fail with a `TypeError`. `CoinbaseWallet.blocked` has it.
- A popup gone before it loaded was blamed on the page alone. The message also says that it may have been closed.
