---
"@ethect/walletconnect": patch
---

When another program uses the nonce of your smart account first, or deploys the account, a wallet answers `400` for the calls once that is 10 blocks deep, and after 15 seconds at least when an operation did it. It answers `100` until then. Before, it answered `400` at once: an app that asks for the calls again could have them paid twice after a reorg. See [several calls](https://ethect.dev/walletconnect/wallet/request/#several-calls).
