---
"@ethect/core": patch
---

A wallet given for a chain, `mainnet.pipe(Transport.eip1193(provider))`, is asked `eth_chainId` with every request. It was asked once: after its user moved it to another chain, reads gave the answers of that chain, and what is kept for good, as the `decimals` of a token, stayed wrong when the wallet came back.

- **A read or a transaction on another chain fails** with a `TransportError`, reason `WrongChain`. So does what the wallet pushes from there. The question is asked again after an answer that is to be kept, and nothing is kept from a wallet that refuses to say its chain.
- **The wallet can be moved back through it.** `wallet_switchEthereumChain`, the other `wallet_` methods and the ones for its accounts pass wherever it is. `Tx.send` asks its signer, which moves the wallet as `onWrongChain` says.
- **`Transport.fallback` and `Transport.weighted` go on to the next member** while a wallet in the list is on another chain. A node on another chain is still a mistake in the list.
