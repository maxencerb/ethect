---
"@ethect/walletconnect": patch
---

A wallet over a smart account answers `400` for calls whose nonce another program used once that one is 10 blocks deep, and `100` until then. Before, it answered `400` at once: an app that asks for the calls again could have them paid twice after a reorg. See [several calls](https://ethect.dev/walletconnect/wallet/request/#several-calls).
