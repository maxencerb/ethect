---
"@ethect/core": patch
"@ethect/walletconnect": patch
---

A success is given only with a receipt whose block the chain has.

On OP Mainnet, Unichain, Ink, World Chain, Soneium and other chains that publish parts of a block (Flashblocks, Subblocks), a node gives the receipt while the block is being built. Every release so far took it for one confirmation. `Tx.wait`, `Tx.send` and `Tx.receipt` could say that a transaction succeeded up to a block early, with a `blockHash` that is of no block. When a sequencer fails while it builds that block, the transaction may not be in the next one. Base published such parts until November 2026.

- `Tx.wait` and `Tx.send` go on until the chain has the block, and give the receipt read then. A deeper wait, `Tx.sync`, a wallet, a Safe and a bundler follow the same rule.
- `Tx.receipt` gives none until then. [`Eth.getTransactionReceipt`](https://ethect.dev/rpc/eth/get-transaction-receipt/) still gives what the node answered.
- `@ethect/walletconnect` says "pending" to the app until then.
- It costs one `eth_getBlockByNumber` when the receipt is there at the first look, as with `Tx.sync`. A wait that watches the blocks has it for free most of the time.

With an older version, write `Tx.confirmations(2)` around your program. `Tx.receipt` has no such option there: use `Tx.wait(hash, { confirmations: 2 })`.
