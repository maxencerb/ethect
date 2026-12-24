---
"@ethect/walletconnect": patch
---

When another program uses the nonce of your smart account first, or deploys the account, a wallet answers `400` for the calls once that is 10 blocks deep, and `100` until then. An operation that did it is 15 seconds old by then too. Before, it answered `400` at once: an app that asks for the calls again could have them paid twice after a reorg. See [several calls](https://ethect.dev/walletconnect/wallet/request/#several-calls).
