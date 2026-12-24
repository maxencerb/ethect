---
"@ethect/core": minor
---

pr: #125

A wallet is listed once. `window.ethereum`, with the id `"injected"`, is in `Wallets.browser` only while no wallet has announced itself.

**Breaking** for a program that looks for `"injected"` beside such a wallet. Take the wallet by its own id, such as `"io.rabby"`, or [add `window.ethereum`](https://ethect.dev/guides/wallets/) with `Wallets.of`. A person who was connected to `"injected"` connects once more.
