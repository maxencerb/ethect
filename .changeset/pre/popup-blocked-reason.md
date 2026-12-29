---
"@ethect/core": minor
---

**A page can tell that the browser blocked the popup of [Coinbase Wallet](https://ethect.dev/reference/coinbase/#blocked).** The `data` in the `cause` of that failure is `{ sent: false, reason: { _tag: "PopupBlocked" } }`. Before, its message was the only thing that said so.
