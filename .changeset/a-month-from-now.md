---
"@ethect/core": patch
---

`Tx.simulateBlocks([{ calls }, { blockOverride: { time }, calls }], { from })` runs calls in several blocks to come, each block after the one before it. It says what a deposit is worth in a month, with one request and nothing sent.

Each block gives its `results`, typed by its calls as `Tx.simulate` does. A call that reverts fails the whole with `Tx.Reverted`. It needs `eth_simulateV1`: a node without it fails with `Tx.Unsupported`. See [`Tx.simulateBlocks`](https://ethect.dev/reference/tx/simulate-blocks/).
