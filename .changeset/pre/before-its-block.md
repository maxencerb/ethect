---
"@ethect/core": patch
---

`Tx.preconfirmed(pending)` gives what a transaction did in a block that is still being built, on the chains that show it: OP Mainnet, Unichain, Ink, World Chain, Soneium. It comes a second or two before the block, for a screen. On any other chain it comes with the block.

What it gives is a `Tx.Preconfirmed`: a `status`, the gas and the logs, with no block hash. No function that takes a receipt takes it. Go on with `Tx.wait` before you act on it. See [`Tx.preconfirmed`](https://ethect.dev/reference/tx/preconfirmed/).
