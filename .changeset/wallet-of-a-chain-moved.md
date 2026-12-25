---
"@ethect/core": patch
---

A wallet given for a chain, `mainnet.pipe(Transport.eip1193(provider))`, is asked `eth_chainId` with every request. It was asked once: after its user moved it to another chain, reads gave the answers of that chain, and what is kept for good, as the `decimals` of a token, stayed wrong when the wallet came back. A request made while the wallet is on another chain now fails with a `TransportError`, reason `WrongChain`.
