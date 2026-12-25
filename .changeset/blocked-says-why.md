---
"@ethect/core": minor
---

**`CoinbaseWallet.blocked` says why no popup opened, in `message`.** A browser that blocks the popups of a page, or a frame that lets the page open none, refused the button too, and the page looked broken. `message` then tells the user to allow popups for the page, or to open it outside of its frame. Without the button, the `Signer.Error` says the same.

**Breaking:** a `CoinbaseWallet.Blocked` written by hand needs its `message`.
