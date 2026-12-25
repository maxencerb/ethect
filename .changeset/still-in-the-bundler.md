---
"@ethect/core": patch
---

`Tx.wait` no longer gives up on an operation that waits in Alto, the bundler of Pimlico. Alto answers `null` to `eth_getUserOperationByHash` for as long as an operation waits, so the wait ended as `TxLost` after two minutes, though the operation could still run. It now asks `pimlico_getUserOperationStatus` first, and goes on while Alto has it. When your server passes only some methods on to the bundler, add this one: without it, the wait ends as before. See [smart accounts](https://ethect.dev/guides/smart-accounts/).

New: `BundlerRpc.pimlicoStatus` asks for it yourself. See [the methods of a bundler](https://ethect.dev/rpc/bundlerrpc/#pimlicostatus).
